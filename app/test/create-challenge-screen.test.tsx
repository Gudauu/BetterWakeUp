/**
 * The challenge setup screen.
 *
 * The acceptance boundary of issue 31 is here twice: the action that commits
 * is not on screen until every applicable disclosure is acknowledged, and a
 * zero deposit challenge is created without a payment step.
 */

import { type ChallengeView, disclosuresFor, type SessionView } from "@betterwakeup/contract";
import { fireEvent, render, screen, userEvent, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError } from "../src/api/errors.ts";
import { type ChallengeDraft, createDraft } from "../src/challenges/draft.ts";
import type { SettingsLauncher } from "../src/device/settings.ts";
import { NO_PROVIDER_MESSAGE, type PaymentSheet } from "../src/payments/payment-sheet.ts";
import { CreateChallengeScreen } from "../src/screens/create-challenge-screen.tsx";
import { SessionProvider } from "../src/session/session-context.tsx";
import { createMemorySessionStore } from "../src/session/session-store.ts";
import { formatDay } from "../src/ui/format.ts";
import {
  challengeView,
  type FakeApi,
  FUNDING_INTENT,
  fakeApi,
  PROJECTION,
  taskView,
} from "./support/fake-api.ts";
import { fakePaymentSheet } from "./support/fake-payment-sheet.ts";
import { createFakePedometer, type FakePedometer } from "./support/fake-pedometer.ts";
import { fakeProvider, fakeProviders } from "./support/fake-providers.ts";
import { fakeSettings } from "./support/fake-settings.ts";

const SESSION: SessionView = {
  accountId: "11111111-1111-4111-8111-111111111111",
  token: "session-token",
  expiresAt: "2027-01-01T00:00:00.000Z",
};

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const ZONE = "America/Los_Angeles";

/**
 * Fourteen hours before the fixture projection's first deadline, so what the
 * plan summary says about the first morning is a fact of the suite rather than
 * of the day it is run on.
 */
const NOW = new Date("2026-09-01T00:00:00.000Z");

function draftWith(overrides: Partial<ChallengeDraft> = {}): ChallengeDraft {
  return { ...createDraft(ZONE), ...overrides };
}

function readyDraft(depositMinorUnits = 0): ChallengeDraft {
  return draftWith({
    timeZoneConfirmed: true,
    depositMinorUnits,
    acknowledgedDisclosures: disclosuresFor(depositMinorUnits).map((item) => item.id),
  });
}

async function renderScreen(
  draft: ChallengeDraft,
  api: FakeApi = fakeApi(),
  // A card the user confirms, which is what every test not about the sheet
  // itself assumes; the real one belongs to a provider and a device.
  paymentSheet: PaymentSheet = fakePaymentSheet(),
  // A phone that can count steps and has been allowed to, which is what every
  // test not about the device itself assumes.
  movementDevice: FakePedometer = createFakePedometer(),
  settings: SettingsLauncher = fakeSettings(),
  // Every test but the ones about a projection that never arrives asserts on a
  // screen whose end date has landed.
  awaitProjection = true,
  // Only the tests about what a created challenge is reported as: the clock the
  // first morning is counted against, and who is told it exists.
  outcome: {
    now?: () => Date;
    onCreated?: (challenge: ChallengeView) => void;
    // The funded path stays built for a later release, so the tests of it draw
    // the deposit field. The one test of the shipped form switches it off.
    fundedChallengesOffered?: boolean;
  } = {},
) {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <SessionProvider
        store={createMemorySessionStore(SESSION)}
        createClient={() => api}
        providers={fakeProviders({ google: fakeProvider() })}
      >
        <CreateChallengeScreen
          initialDraft={draft}
          paymentSheet={paymentSheet}
          movementDevice={movementDevice}
          settings={settings}
          fundedChallengesOffered={outcome.fundedChallengesOffered ?? true}
          now={outcome.now ?? (() => NOW)}
          {...(outcome.onCreated === undefined ? {} : { onCreated: outcome.onCreated })}
        />
      </SessionProvider>
    </SafeAreaProvider>,
  );
  // The screen asks for a projection as it mounts; letting that settle here
  // keeps every test below asserting on a settled screen.
  if (awaitProjection) {
    await waitFor(() => expect(screen.queryByTestId("projection")).not.toBeNull());
  } else {
    await waitFor(() => expect(screen.queryByTestId("projection-pending")).toBeNull());
  }
  return api;
}

describe("the action that commits", () => {
  it("is absent until every applicable disclosure is acknowledged", async () => {
    const draft = readyDraft(2000);
    await renderScreen({
      ...draft,
      acknowledgedDisclosures: draft.acknowledgedDisclosures.slice(1),
    });

    expect(screen.queryByTestId("deposit-and-start")).toBeNull();
    expect(screen.getByTestId("not-ready")).toHaveTextContent(/Turn on I understand/);
  });

  it("appears once the last one is acknowledged, and goes again if it is withdrawn", async () => {
    const draft = readyDraft(2000);
    await renderScreen({ ...draft, acknowledgedDisclosures: [] });

    expect(screen.queryByTestId("deposit-and-start")).toBeNull();

    await fireEvent(screen.getByTestId("disclosures-ack"), "valueChange", true);
    expect(screen.getByTestId("deposit-and-start")).toBeOnTheScreen();

    await fireEvent(screen.getByTestId("disclosures-ack"), "valueChange", false);
    expect(screen.queryByTestId("deposit-and-start")).toBeNull();
  });

  it("is absent until the time zone is confirmed", async () => {
    await renderScreen({ ...readyDraft(), timeZoneConfirmed: false });

    expect(screen.queryByTestId("start-challenge")).toBeNull();
    expect(screen.getByTestId("not-ready")).toHaveTextContent(/Confirm your time zone/);

    await fireEvent(screen.getByTestId("confirm-time-zone"), "valueChange", true);
    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
  });

  it("shows the device's zone so the user is confirming something specific", async () => {
    await renderScreen(readyDraft());

    expect(screen.getByTestId("time-zone")).toHaveTextContent(new RegExp(ZONE));
  });
});

describe("a zero deposit challenge", () => {
  it("is created and run without any payment step", async () => {
    const api = await renderScreen(readyDraft(), fakeApi());

    await userEvent.press(screen.getByTestId("start-challenge"));

    expect(screen.getByTestId("challenge-created")).toBeOnTheScreen();
    expect(api.names()).not.toContain("createFundingIntent");
    expect(api.names()).toContain("createChallenge");
  });

  it("shows the money disclosures only once there is money at stake", async () => {
    const fundedOnly = disclosuresFor(2000).filter((item) => item.scope === "funded");
    await renderScreen(readyDraft());

    for (const item of fundedOnly) {
      expect(screen.queryByTestId(`disclosure-${item.id}`)).toBeNull();
    }
    for (const item of disclosuresFor(0)) {
      expect(screen.getByTestId(`disclosure-${item.id}`)).toBeOnTheScreen();
    }
  });
});

describe("a funded challenge", () => {
  it("authorizes a hold and says the challenge starts on the bank's confirmation", async () => {
    const api = await renderScreen(readyDraft(2000));

    await userEvent.press(screen.getByTestId("deposit-and-start"));

    expect(screen.getByTestId("challenge-funding")).toBeOnTheScreen();
    expect(api.names()).toContain("createFundingIntent");
    expect(api.names()).not.toContain("createChallenge");
    // And it is watching for the challenge rather than telling the user to
    // come back later: the hold is confirmed by the provider, not by any
    // press on this screen.
    expect(await screen.findByTestId("funding-waiting")).toBeOnTheScreen();
    await waitFor(() => expect(api.names()).toContain("getCurrentChallenge"));
  });

  it("asks for a card, with the intent's own secret and the amount at stake", async () => {
    // The hold is authorized on the device. Without this the app waited for a
    // bank nobody had asked anything of: the user was never shown a sheet.
    const sheet = fakePaymentSheet();
    const api = await renderScreen(readyDraft(2000), fakeApi(), sheet);

    await userEvent.press(screen.getByTestId("deposit-and-start"));

    await waitFor(() => expect(sheet.presented).toHaveLength(1));
    expect(sheet.presented[0]).toEqual({
      clientSecret: FUNDING_INTENT.providerClientSecret,
      amountMinorUnits: 2000,
      currency: "USD",
    });
    // The intent is what the sheet completes, so it is asked for first.
    expect(api.names().indexOf("createFundingIntent")).toBeLessThan(
      api.names().indexOf("getCurrentChallenge"),
    );
  });

  it("goes back to the form when the user closes the sheet, saying nothing was charged", async () => {
    const api = await renderScreen(
      readyDraft(2000),
      fakeApi(),
      fakePaymentSheet({ answer: { status: "cancelled" } }),
    );

    await userEvent.press(screen.getByTestId("deposit-and-start"));

    expect(await screen.findByTestId("create-challenge")).toBeOnTheScreen();
    expect(screen.getByTestId("funding-notice")).toHaveTextContent(/Nothing was charged/);
    // A cancelled sheet authorized nothing, so there is nothing to watch for.
    expect(api.names()).not.toContain("getCurrentChallenge");
  });

  it("lets a declined card be tried again on the same intent", async () => {
    const sheet = fakePaymentSheet({
      answer: (attempt) =>
        attempt === 0
          ? { status: "failed", message: "Your card was declined." }
          : { status: "authorized" },
    });
    await renderScreen(readyDraft(2000), fakeApi(), sheet);

    await userEvent.press(screen.getByTestId("deposit-and-start"));

    expect(await screen.findByTestId("funding-card-error")).toHaveTextContent(/declined/);
    await userEvent.press(screen.getByTestId("funding-card-retry"));

    expect(await screen.findByTestId("funding-waiting")).toBeOnTheScreen();
    expect(sheet.presented).toHaveLength(2);
    expect(sheet.presented[1]?.clientSecret).toBe(FUNDING_INTENT.providerClientSecret);
  });

  it("survives a sheet that could not be opened at all", async () => {
    await renderScreen(readyDraft(2000), fakeApi(), fakePaymentSheet({ throws: true }));

    await userEvent.press(screen.getByTestId("deposit-and-start"));

    expect(await screen.findByTestId("funding-card-error")).toHaveTextContent(
      /Nothing was charged/,
    );
  });

  it("offers the same challenge without a deposit when this build takes no cards", async () => {
    // The honest answer to a build with no payment provider: the product that
    // works today is the one with nothing but the habit at stake, and the user
    // is one press away from it rather than stuck at a sheet that never opens.
    await renderScreen(
      readyDraft(2000),
      fakeApi(),
      fakePaymentSheet({ answer: { status: "unavailable", message: NO_PROVIDER_MESSAGE } }),
    );

    await userEvent.press(screen.getByTestId("deposit-and-start"));

    expect(await screen.findByTestId("funding-unavailable")).toHaveTextContent(
      /not available in this build/,
    );

    await userEvent.press(screen.getByTestId("funding-without-deposit"));

    expect(await screen.findByTestId("create-challenge")).toBeOnTheScreen();
    expect(screen.getByTestId("field-deposit")).toHaveProp("value", "");
    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
    expect(screen.getByTestId("funding-notice")).toHaveTextContent(/deposit is off/);
  });

  it("moves on by itself once the hold clears and the challenge exists", async () => {
    const funded = challengeView({
      configuration: {
        ...challengeView().configuration,
        deposit: { amount: 2000, currency: "USD" },
      },
    });
    const created = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <SessionProvider
          store={createMemorySessionStore(SESSION)}
          createClient={() =>
            fakeApi({ getCurrentChallenge: { challenge: funded, lastEnded: null } })
          }
          providers={fakeProviders({ google: fakeProvider() })}
        >
          <CreateChallengeScreen
            initialDraft={readyDraft(2000)}
            onCreated={created}
            paymentSheet={fakePaymentSheet()}
            movementDevice={createFakePedometer()}
            settings={fakeSettings()}
          />
        </SessionProvider>
      </SafeAreaProvider>,
    );
    await waitFor(() => expect(screen.queryByTestId("deposit-and-start")).not.toBeNull());

    await userEvent.press(screen.getByTestId("deposit-and-start"));

    expect(await screen.findByTestId("challenge-created")).toBeOnTheScreen();
    // The challenge is handed back on the way out, not on arrival: a caller
    // told at once would swap this screen away before it could be read.
    expect(created).not.toHaveBeenCalled();

    await userEvent.press(screen.getByTestId("created-done"));

    expect(created).toHaveBeenCalledWith(funded);
  });

  it("offers no deposit action when the plan runs past the maximum duration", async () => {
    await renderScreen(
      readyDraft(2000),
      fakeApi({
        createChallengeProjection: { ...PROJECTION, withinMaximumDuration: false },
      }),
    );

    expect(screen.getByTestId("maximum-duration")).toBeOnTheScreen();
    expect(screen.queryByTestId("deposit-and-start")).toBeNull();
  });

  it("offers no start when a plan with no deposit runs past the maximum duration", async () => {
    // The first release caps every challenge, not only funded ones.
    await renderScreen(
      readyDraft(0),
      fakeApi({
        createChallengeProjection: { ...PROJECTION, withinMaximumDuration: false },
      }),
    );

    expect(screen.getByTestId("maximum-duration")).toBeOnTheScreen();
    expect(screen.queryByTestId("start-challenge")).toBeNull();
  });
});

describe("the shipped form offers no deposit", () => {
  it("draws no deposit field and says nothing is at stake", async () => {
    await renderScreen(readyDraft(0), fakeApi(), undefined, undefined, undefined, true, {
      fundedChallengesOffered: false,
    });

    expect(screen.queryByTestId("field-deposit")).toBeNull();
    expect(screen.getByTestId("no-deposit-offered")).toBeOnTheScreen();
    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
  });
});

describe("what the screen shows about the plan", () => {
  it("shows the server's own projected end date, read as a day rather than as ISO", async () => {
    await renderScreen(readyDraft());

    const projection = screen.getByTestId("projection");
    expect(projection).toHaveTextContent(new RegExp(formatDay(PROJECTION.projectedEndDate)));
    expect(projection).toHaveTextContent(new RegExp(formatDay(PROJECTION.firstTaskDate)));
    // The dates the server speaks are never shown to the user as it speaks them.
    expect(projection).not.toHaveTextContent(new RegExp(PROJECTION.projectedEndDate));
  });

  it("names the time the first morning is due and how soon that is", async () => {
    await renderScreen(readyDraft());

    // 14:00Z read in the challenge's own zone, beside the day it falls on.
    expect(screen.getByTestId("projection-first-morning")).toHaveTextContent(/7:00/);
    expect(screen.getByTestId("projection-first-countdown")).toHaveTextContent(
      /That is 14 hours from now/,
    );
    expect(screen.queryByTestId("projection-first-caution")).toBeNull();
  });

  it("warns when the first walk is already open, so no reminder will ring for it", async () => {
    // Five minutes before the deadline, inside the draft's ten minute window.
    await renderScreen(
      { ...readyDraft(), noRegretMinutes: 0 },
      fakeApi(),
      fakePaymentSheet(),
      createFakePedometer(),
      fakeSettings(),
      true,
      { now: () => new Date("2026-09-01T13:55:00.000Z") },
    );

    expect(screen.getByTestId("projection-first-caution")).toHaveTextContent(
      /already open, so no reminder will ring for it/,
    );
  });

  it("warns that the plan has gone stale once its first cutoff has passed", async () => {
    // The draft's own No Regret Time is eight hours, so an hour before the
    // deadline the schedule engine would already have moved to the next morning.
    await renderScreen(
      readyDraft(),
      fakeApi(),
      fakePaymentSheet(),
      createFakePedometer(),
      fakeSettings(),
      true,
      { now: () => new Date("2026-09-01T13:00:00.000Z") },
    );

    expect(screen.getByTestId("projection-first-caution")).toHaveTextContent(
      /inside your No Regret Time/,
    );
    expect(screen.getByTestId("projection-first-countdown")).toHaveTextContent(
      /only 1 hour from now/,
    );
  });

  it("reads the mornings back as the arrangement they add up to", async () => {
    await renderScreen(readyDraft());

    expect(screen.getByTestId("projection-schedule")).toHaveTextContent(/Mon-Fri at 7:00 AM/);
  });

  it("asks again when the configuration changes", async () => {
    const api = await renderScreen(readyDraft());
    const before = api.names().filter((name) => name === "createChallengeProjection").length;

    await userEvent.press(screen.getByTestId("weekday-saturday"));

    expect(api.names().filter((name) => name === "createChallengeProjection").length).toBe(
      before + 1,
    );
  });

  it("does not ask again for something that does not change the plan", async () => {
    // Acknowledging a statement or confirming a zone changes the draft without
    // changing the schedule the server would project.
    const api = await renderScreen({ ...readyDraft(), timeZoneConfirmed: false });
    const before = api.names().filter((name) => name === "createChallengeProjection").length;

    await fireEvent(screen.getByTestId("confirm-time-zone"), "valueChange", true);

    expect(api.names().filter((name) => name === "createChallengeProjection").length).toBe(before);
  });

  it("says the end date did not come back, rather than working it out forever", async () => {
    // Left as "Working out the end date", a failed read is a form that never
    // becomes ready with nothing on screen admitting why.
    await renderScreen(
      readyDraft(),
      fakeApi({
        createChallengeProjection: new ApiError("internal_error", "boom", { status: 500 }),
      }),
      undefined,
      undefined,
      undefined,
      false,
    );

    expect(screen.getByTestId("projection-unavailable")).toHaveTextContent(
      /could not be worked out just now/,
    );
    expect(screen.queryByTestId("projection-pending")).toBeNull();
  });

  it("names the connection when the projection never reached the server", async () => {
    await renderScreen(
      readyDraft(),
      fakeApi({
        createChallengeProjection: new ApiError("internal_error", "offline", { status: null }),
      }),
      undefined,
      undefined,
      undefined,
      false,
    );

    expect(screen.getByTestId("projection-unavailable")).toHaveTextContent(/No connection/);
    // An unfunded challenge is startable without an end date, so the press it
    // came for is still there.
    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
  });

  it("asks again when the retry is pressed, and shows what comes back", async () => {
    let attempts = 0;
    const api = await renderScreen(
      readyDraft(),
      fakeApi({
        createChallengeProjection: () => {
          attempts += 1;
          return attempts === 1
            ? new ApiError("internal_error", "offline", { status: null })
            : PROJECTION;
        },
      }),
      undefined,
      undefined,
      undefined,
      false,
    );
    const before = api.names().filter((name) => name === "createChallengeProjection").length;

    await userEvent.press(screen.getByTestId("projection-retry"));

    expect(await screen.findByTestId("projection")).toHaveTextContent(
      new RegExp(formatDay(PROJECTION.projectedEndDate)),
    );
    expect(screen.queryByTestId("projection-unavailable")).toBeNull();
    expect(api.names().filter((name) => name === "createChallengeProjection").length).toBe(
      before + 1,
    );
  });

  it("tells a funded plan that the deposit step is held back by the missing end date", async () => {
    // The deposit action is gated on the server's maximum-duration answer, so a
    // projection that never arrives withholds it. Before, that left an empty
    // banner and no button, with nothing to press and nothing to read.
    await renderScreen(
      readyDraft(2000),
      fakeApi({
        createChallengeProjection: new ApiError("internal_error", "offline", { status: null }),
      }),
      undefined,
      undefined,
      undefined,
      false,
    );

    expect(screen.queryByTestId("deposit-and-start")).toBeNull();
    expect(screen.getByTestId("not-ready")).toHaveTextContent(/deposit step is not open/);
  });

  it("says what the summary is waiting for while the form is not yet a plan", async () => {
    await renderScreen(
      { ...readyDraft(), schedule: [] },
      undefined,
      undefined,
      undefined,
      undefined,
      false,
    );

    expect(screen.getByTestId("projection-unconfigured")).toHaveTextContent(
      /once the days, deadlines and counts above are set/,
    );
    expect(screen.queryByTestId("projection-pending")).toBeNull();
  });

  it("says one plain sentence when the server refuses the challenge", async () => {
    const api = await renderScreen(
      readyDraft(),
      fakeApi({
        createChallenge: Object.assign(new Error("boom"), {}),
      }),
    );

    await userEvent.press(screen.getByTestId("start-challenge"));

    expect(screen.getByTestId("start-error")).toBeOnTheScreen();
    expect(api.names()).toContain("createChallenge");
  });

  it("tells the user what a created challenge came to", async () => {
    await renderScreen(
      readyDraft(),
      fakeApi({
        createChallenge: { challenge: challengeView({ projectedEndDate: "2027-03-04" }) },
      }),
    );

    await userEvent.press(screen.getByTestId("start-challenge"));

    expect(screen.getByTestId("challenge-created")).toHaveTextContent(
      new RegExp(formatDay("2027-03-04")),
    );
  });

  it("names the first morning and counts its deadline down", async () => {
    await renderScreen(
      readyDraft(),
      fakeApi({ createChallenge: { challenge: challengeView({ currentTask: taskView() }) } }),
      fakePaymentSheet(),
      createFakePedometer(),
      fakeSettings(),
      true,
      // Ten hours before the fixture task's 14:00Z deadline.
      { now: () => new Date("2026-09-01T04:00:00.000Z") },
    );

    await userEvent.press(screen.getByTestId("start-challenge"));

    expect(screen.getByTestId("created-first")).toHaveTextContent(/Tuesday, September 1/);
    expect(screen.getByTestId("created-countdown")).toHaveTextContent(/10 hours/);
    expect(screen.getByTestId("created-stake")).toHaveTextContent(/Nothing/);
  });

  it("warns when the challenge just made is already due within the hour", async () => {
    await renderScreen(
      readyDraft(),
      fakeApi({ createChallenge: { challenge: challengeView({ currentTask: taskView() }) } }),
      fakePaymentSheet(),
      createFakePedometer(),
      fakeSettings(),
      true,
      // Set up at 6:30 AM, with the first walk already open.
      { now: () => new Date("2026-09-01T13:30:00.000Z") },
    );

    await userEvent.press(screen.getByTestId("start-challenge"));

    expect(screen.getByTestId("created-countdown-closing")).toHaveTextContent(/30 minutes/);
    expect(screen.queryByTestId("created-countdown")).toBeNull();
  });

  it("hands the challenge back on the way out rather than on the press that made it", async () => {
    const created = jest.fn();
    await renderScreen(
      readyDraft(),
      fakeApi(),
      fakePaymentSheet(),
      createFakePedometer(),
      fakeSettings(),
      true,
      { onCreated: created },
    );

    await userEvent.press(screen.getByTestId("start-challenge"));

    expect(created).not.toHaveBeenCalled();

    await userEvent.press(screen.getByTestId("created-done"));

    expect(created).toHaveBeenCalledTimes(1);
  });
});

describe("the form the user fills in", () => {
  it("asks for the deposit in dollars, and stores the cents the contract wants", async () => {
    // Started funded so the money statements are already acknowledged; this
    // test is about the unit the field is read in, not about readiness.
    await renderScreen(readyDraft(2000));

    await fireEvent.changeText(screen.getByTestId("field-deposit"), "35");

    // Thirty-five typed into a field labelled with a dollar sign is
    // thirty-five dollars, not thirty-five cents.
    expect(screen.getByTestId("deposit-and-start")).toHaveTextContent(/Deposit \$35\.00 and start/);
  });

  it("keeps a half-typed amount on screen instead of rounding it away", async () => {
    await renderScreen(readyDraft(2000));

    const deposit = screen.getByTestId("field-deposit");
    await fireEvent.changeText(deposit, "12.");
    expect(deposit).toHaveProp("value", "12.");

    await fireEvent.changeText(deposit, "12.5");
    expect(screen.getByTestId("deposit-and-start")).toHaveTextContent(/Deposit \$12\.50 and start/);
  });

  it("reads the deposit back under the box, so twenty is visibly not twenty cents", async () => {
    await renderScreen(readyDraft(2000));

    await fireEvent.changeText(screen.getByTestId("field-deposit"), "20");

    expect(screen.getByTestId("field-deposit-reading")).toHaveTextContent(
      /That is \$20\.00 held on your card/,
    );
  });

  it("names what is wrong beside the deposit rather than in a banner of schema words", async () => {
    await renderScreen(readyDraft(2000));

    await fireEvent.changeText(screen.getByTestId("field-deposit"), "0.50");

    expect(screen.getByTestId("field-deposit-problem")).toHaveTextContent(/at least \$1\.00/);
    expect(screen.getByTestId("create-challenge")).not.toHaveTextContent(/minor units/);
  });

  it("will not start a challenge against a deposit the user is midway through replacing", async () => {
    await renderScreen(readyDraft(2000));

    // The old behaviour: unreadable text became `0`, so the form quietly
    // offered to start the challenge with nothing at stake.
    await fireEvent.changeText(screen.getByTestId("field-deposit"), "2o");

    expect(screen.queryByTestId("deposit-and-start")).toBeNull();
    expect(screen.queryByTestId("start-challenge")).toBeNull();
    expect(screen.getByTestId("not-ready")).toHaveTextContent(/deposit is not an amount yet/);

    await fireEvent.changeText(screen.getByTestId("field-deposit"), "20");

    expect(screen.getByTestId("deposit-and-start")).toHaveTextContent(/Deposit \$20\.00 and start/);
  });

  it("lets the box be cleared back to a challenge with nothing at stake", async () => {
    await renderScreen(readyDraft(2000));

    await fireEvent.changeText(screen.getByTestId("field-deposit"), "");

    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
  });

  it("says a large deposit back out loud, because 200 and 20 are one keystroke apart", async () => {
    await renderScreen(readyDraft(2000));

    await fireEvent.changeText(screen.getByTestId("field-deposit"), "200");

    expect(screen.getByTestId("field-deposit-caution")).toHaveTextContent(
      /\$200\.00 held on your card.*Check that is the amount you meant/,
    );
    // A caution and not a bar: the app has no maximum to enforce.
    expect(screen.getByTestId("deposit-and-start")).toBeOnTheScreen();
  });

  it("picks the walk window with presets and a one-minute stepper", async () => {
    const api = await renderScreen(readyDraft());
    const user = userEvent.setup();

    // Ten minutes by default, read back against the 7:00 AM mornings.
    expect(screen.getByTestId("walk-window-stepper-value")).toHaveTextContent("10 minutes");
    expect(screen.getByTestId("walk-window-reading")).toHaveTextContent(
      /A 7:00 AM morning opens at 6:50 AM/,
    );

    await user.press(screen.getByTestId("walk-window-preset-30"));
    await user.press(screen.getByTestId("walk-window-stepper-increment"));

    expect(screen.getByTestId("walk-window-stepper-value")).toHaveTextContent("31 minutes");
    expect(screen.getByTestId("walk-window-preset-30")).toHaveProp("accessibilityState", {
      selected: false,
    });
    expect(screen.getByTestId("walk-window-reading")).toHaveTextContent(/opens at 6:29 AM/);

    await user.press(screen.getByTestId("start-challenge"));

    const created = api.calls.find((call) => call.name === "createChallenge");
    expect(
      (created?.input as { body: { configuration: { walkWindowMinutes: number } } }).body
        .configuration.walkWindowMinutes,
    ).toBe(31);
  });

  it("stops the stepper at the window's bounds", async () => {
    await renderScreen({ ...readyDraft(), walkWindowMinutes: 4 });
    const user = userEvent.setup();

    await user.press(screen.getByTestId("walk-window-stepper-decrement"));
    expect(screen.getByTestId("walk-window-stepper-value")).toHaveTextContent("3 minutes");
    expect(screen.getByTestId("walk-window-stepper-decrement")).toBeDisabled();

    await user.press(screen.getByTestId("walk-window-stepper-decrement"));
    expect(screen.getByTestId("walk-window-stepper-value")).toHaveTextContent("3 minutes");
  });

  it("takes a deadline typed the way a person says it, not only as HH:MM", async () => {
    const api = await renderScreen(readyDraft());

    await fireEvent.changeText(screen.getByTestId("deadline-monday"), "6:15 am");

    // What was typed stays on screen, and what it comes to is stated under it
    // so nobody is left guessing which of the two the challenge will use.
    expect(screen.getByTestId("deadline-monday")).toHaveProp("value", "6:15 am");
    expect(screen.getByTestId("deadline-monday-reading")).toHaveTextContent(/That is 6:15 AM/);

    await userEvent.press(screen.getByTestId("start-challenge"));

    const created = api.calls.find((call) => call.name === "createChallenge");
    const schedule = (
      created?.input as { body: { configuration: { schedule: readonly unknown[] } } }
    ).body.configuration.schedule;
    expect(schedule).toContainEqual({ weekday: "monday", deadline: "06:15" });
  });

  it("names what is wrong beside the deadline rather than as a schema path", async () => {
    await renderScreen(readyDraft());

    await fireEvent.changeText(screen.getByTestId("deadline-monday"), "morning");

    expect(screen.getByTestId("deadline-monday-problem")).toHaveTextContent(/Not a time yet/);
    // The old behaviour: a zod message naming a path into the request body,
    // in a card two sections below the field that caused it.
    expect(screen.getByTestId("create-challenge")).not.toHaveTextContent(/schedule\./);
  });

  it("will not start a challenge against a deadline the user is midway through replacing", async () => {
    await renderScreen(readyDraft());

    await fireEvent.changeText(screen.getByTestId("deadline-monday"), "6:");

    expect(screen.queryByTestId("start-challenge")).toBeNull();
    expect(screen.getByTestId("not-ready")).toHaveTextContent(/deadlines is not a time yet/);

    await fireEvent.changeText(screen.getByTestId("deadline-monday"), "6:45");

    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
  });

  it("stops blocking on a weekday whose field is no longer on screen", async () => {
    await renderScreen(readyDraft());

    // Saturday is off in the default draft, so turn it on, break it, turn it
    // back off: the form must not stay stuck on a field nobody can see.
    await userEvent.press(screen.getByTestId("weekday-saturday"));
    await fireEvent.changeText(screen.getByTestId("deadline-saturday"), "nope");
    expect(screen.queryByTestId("start-challenge")).toBeNull();

    await userEvent.press(screen.getByTestId("weekday-saturday"));

    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
  });

  it("says how many mornings a week the chosen weekdays come to", async () => {
    await renderScreen(readyDraft());

    expect(screen.getByTestId("weekday-summary")).toHaveTextContent(/5 mornings a week/);

    await userEvent.press(screen.getByTestId("weekday-saturday"));

    expect(screen.getByTestId("weekday-summary")).toHaveTextContent(/6 mornings a week/);
  });

  it("reads No Regret Time back in hours, since nobody thinks in 480 minutes", async () => {
    await renderScreen(readyDraft());

    expect(screen.getByTestId("create-challenge")).toHaveTextContent(
      /can be skipped until 11:00 PM the day before/,
    );
  });

  it("says what No Regret Time does, against the mornings already picked", async () => {
    await renderScreen(readyDraft());

    // The field used to be described as how long the user has to stay up,
    // which is a promise about a different thing entirely. It is the notice
    // needed to skip a morning, and 480 minutes only becomes concrete as the
    // clock time a 7:00 AM morning stops being skippable.
    expect(screen.getByTestId("create-challenge")).toHaveTextContent(
      /Notice needed to skip a morning/,
    );
    expect(screen.getByTestId("create-challenge")).not.toHaveTextContent(
      /how long you have to stay up/i,
    );
    expect(screen.getByTestId("create-challenge")).toHaveTextContent(
      /can be skipped until 11:00 PM the day before/,
    );
  });

  it("lets a number be cleared and retyped rather than snapping the box back to zero", async () => {
    const api = await renderScreen(readyDraft());

    await fireEvent.changeText(screen.getByTestId("field-required-task-count"), "");
    // The old behaviour: an empty box was written down as zero and read back
    // as "0", so the next digit typed made 30 into 03.
    expect(screen.getByTestId("field-required-task-count")).toHaveProp("value", "");

    await fireEvent.changeText(screen.getByTestId("field-required-task-count"), "25");
    expect(screen.getByTestId("field-required-task-count")).toHaveProp("value", "25");

    await userEvent.press(screen.getByTestId("start-challenge"));

    const created = api.calls.find((call) => call.name === "createChallenge");
    expect(
      (created?.input as { body: { configuration: { requiredTaskCount: number } } }).body
        .configuration.requiredTaskCount,
    ).toBe(25);
  });

  it("says at the Days to complete field when the number is past the limit, and will not start", async () => {
    await renderScreen(readyDraft());

    await fireEvent.changeText(screen.getByTestId("field-required-task-count"), "45");

    expect(screen.getByText("A challenge can ask for at most 30 days.")).toBeOnTheScreen();
    expect(screen.queryByTestId("start-challenge")).toBeNull();
  });

  it("will not start a challenge against a number the user is midway through replacing", async () => {
    await renderScreen(readyDraft());

    await fireEvent.changeText(screen.getByTestId("field-step-target"), "");

    expect(screen.queryByTestId("start-challenge")).toBeNull();
    expect(screen.getByTestId("field-step-target-problem")).toHaveTextContent(
      /how many steps a morning walk has to reach/,
    );
    expect(screen.getByTestId("not-ready")).toHaveTextContent(/numbers is not filled in yet/);

    await fireEvent.changeText(screen.getByTestId("field-step-target"), "250");

    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
  });

  it("names a number below its minimum beside the field rather than as a schema path", async () => {
    await renderScreen(readyDraft());

    await fireEvent.changeText(screen.getByTestId("field-step-target"), "0");

    expect(screen.getByTestId("field-step-target-problem")).toHaveTextContent(/at least one step/);
    // The old behaviour: "stepTarget: Too small: expected number to be >=1",
    // in a card below the field that caused it.
    expect(screen.getByTestId("create-challenge")).not.toHaveTextContent(/stepTarget/);
    expect(screen.queryByTestId("configuration-problems")).toBeNull();
  });

  it("leaves a way out of the funding screen rather than stranding the user there", async () => {
    const cancelled = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <SessionProvider
          store={createMemorySessionStore(SESSION)}
          createClient={() => fakeApi()}
          providers={fakeProviders({ google: fakeProvider() })}
        >
          <CreateChallengeScreen
            initialDraft={readyDraft(2000)}
            onCancel={cancelled}
            paymentSheet={fakePaymentSheet()}
            movementDevice={createFakePedometer()}
            settings={fakeSettings()}
          />
        </SessionProvider>
      </SafeAreaProvider>,
    );
    await waitFor(() => expect(screen.queryByTestId("deposit-and-start")).not.toBeNull());

    await userEvent.press(screen.getByTestId("deposit-and-start"));
    await userEvent.press(screen.getByTestId("funding-done"));

    // Leaving an authorized hold is reported as a change, because the
    // challenge can come into existence a moment after the user stops
    // watching for it, and home has to ask again to find it.
    expect(cancelled).toHaveBeenCalledWith(true);
  });
});

describe("what this phone can do about a walk", () => {
  it("says the step counter is there and motion access is on", async () => {
    await renderScreen(readyDraft());

    expect(await screen.findByTestId("device-ready")).toBeOnTheScreen();
    expect(screen.getByTestId("device-readiness")).toHaveTextContent(/Step counting is on/);
    // Nothing is in the way, so the challenge is startable.
    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
  });

  it("refuses to start a challenge on a phone with no step counter", async () => {
    await renderScreen(
      readyDraft(2000),
      fakeApi(),
      fakePaymentSheet(),
      createFakePedometer({ available: false }),
    );

    expect(await screen.findByTestId("device-unsupported")).toBeOnTheScreen();
    expect(screen.getByTestId("device-readiness")).toHaveTextContent(/no step counter/);
    // The money is what makes this a bar rather than a warning: every morning
    // of this challenge would be lost on a phone that cannot count a step.
    expect(screen.queryByTestId("deposit-and-start")).toBeNull();
    expect(screen.getByTestId("not-ready")).toHaveTextContent(/cannot be started on a phone/);
  });

  it("asks for motion access before the deposit rather than on the first morning", async () => {
    const pedometer = createFakePedometer({ permission: "undetermined" });
    await renderScreen(readyDraft(), fakeApi(), fakePaymentSheet(), pedometer);

    expect(await screen.findByTestId("device-askable")).toBeOnTheScreen();
    await userEvent.press(screen.getByTestId("device-allow-motion"));

    expect(pedometer.requests).toBe(1);
    expect(await screen.findByTestId("device-ready")).toBeOnTheScreen();
  });

  it("warns about a refused permission and offers the settings page, without barring the start", async () => {
    const settings = fakeSettings();
    await renderScreen(
      readyDraft(),
      fakeApi(),
      fakePaymentSheet(),
      createFakePedometer({ permission: "denied" }),
      settings,
    );

    expect(await screen.findByTestId("device-refused")).toBeOnTheScreen();
    expect(screen.getByTestId("device-readiness")).toHaveTextContent(/Motion access is off/);
    await userEvent.press(screen.getByTestId("device-refused-settings"));
    expect(settings.opened).toBe(1);

    // A permission turned on before the first morning costs nothing, so this
    // is said loudly and stops nobody.
    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
  });

  it("re-reads the phone when the user says they have changed it", async () => {
    const pedometer = createFakePedometer({ permission: "denied" });
    await renderScreen(readyDraft(), fakeApi(), fakePaymentSheet(), pedometer);
    expect(await screen.findByTestId("device-refused")).toBeOnTheScreen();

    // Changed on a settings page the app was not in front of, which is why
    // nothing but a press can tell the screen to look again.
    pedometer.permission = "granted";
    await userEvent.press(screen.getByTestId("device-recheck"));

    expect(await screen.findByTestId("device-ready")).toBeOnTheScreen();
  });

  it("does not bar a start over a device that would not answer", async () => {
    await renderScreen(
      readyDraft(),
      fakeApi(),
      fakePaymentSheet(),
      createFakePedometer({
        isAvailable: () => Promise.reject(new Error("sensor unavailable")),
      }),
    );

    expect(await screen.findByTestId("device-unknown")).toBeOnTheScreen();
    expect(screen.getByTestId("start-challenge")).toBeOnTheScreen();
  });
});
