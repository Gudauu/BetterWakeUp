# Development backend deployment

This runbook deploys the development API to AWS and points it at the active
Neon database. It does not deploy the Expo app. The production stage follows the
same steps with the differences under "Production stage" at the end.

Run it from the repository root. Stop if any identity, diff, migration, or
probe does not match the expected result. Never paste or print the database URL.
It contains the database password.

## Deployment facts

| Item | Value |
| --- | --- |
| AWS account | `195950944150` |
| AWS region | `us-east-2` |
| CloudFormation stack | `BetterWakeUp-Api-dev` |
| Lambda function | `betterwakeup-api-dev` |
| API URL | `https://v2lss2uehl656cxcweqxjezyxi0pvqxw.lambda-url.us-east-2.on.aws` |
| Database parameter | `/betterwakeup/dev/secrets/database-url` |
| Neon project | `BetterWakeUp` (`raspy-fire-73288057`) |
| Neon branch | `production` |
| Neon role | `neondb_owner` |
| Neon database | `neondb` |

The Neon branch is currently named `production`, but this procedure uses it for
the development API. Do not infer the AWS stage from the branch name.

## 1. Check the checkout and credentials

Deploy a committed, clean checkout so the running code can be traced back to a
Git commit.

```sh
test -z "$(git status --porcelain)"
git rev-parse HEAD
pnpm run check

aws sts get-caller-identity --query '{Account:Account,Arn:Arn}' --output json
pnpm dlx neonctl@3.6.0 auth
```

The AWS account must be `195950944150`. Neon authentication opens a browser and
stores the resulting CLI session outside the repository.

## 2. Retrieve and verify the active database URL

Keep shell tracing off while the connection string is in memory. The pooled
hostname is required because the Lambda selects the Neon serverless driver from
that hostname.

```sh
set -euo pipefail
set +x

DATABASE_URL=$(pnpm --silent dlx neonctl@3.6.0 connection-string production \
  --project-id raspy-fire-73288057 \
  --role-name neondb_owner \
  --database-name neondb \
  --pooled \
  --ssl require)

PGCONNECT_TIMEOUT=15 psql "$DATABASE_URL" \
  --no-psqlrc \
  --set ON_ERROR_STOP=1 \
  --tuples-only \
  --command 'select 1;' | grep -q '1'
```

Do not continue if this fails. A reachable hostname is not enough. The probe
must authenticate successfully.

## 3. Update Parameter Store

Write the verified URL as a SecureString, read it back, and prove that the value
AWS now holds can connect. None of these commands prints the value.

```sh
aws ssm put-parameter \
  --name /betterwakeup/dev/secrets/database-url \
  --type SecureString \
  --value "$DATABASE_URL" \
  --overwrite \
  --region us-east-2 \
  --query '{Version:Version,Tier:Tier}' \
  --output json

DEPLOYED_DATABASE_URL=$(aws ssm get-parameter \
  --name /betterwakeup/dev/secrets/database-url \
  --with-decryption \
  --region us-east-2 \
  --query Parameter.Value \
  --output text)

PGCONNECT_TIMEOUT=15 psql "$DEPLOYED_DATABASE_URL" \
  --no-psqlrc \
  --set ON_ERROR_STOP=1 \
  --tuples-only \
  --command 'select 1;' | grep -q '1'
```

## 4. Apply migrations

Migrations must reach the database before code that expects the new schema.

```sh
DATABASE_URL="$DEPLOYED_DATABASE_URL" \
  pnpm --filter @betterwakeup/server run db:migrate
```

The command must report `Migrations applied via neon-serverless.`

## 5. Build the Lambda bundle

The Lambda bundle must be CommonJS. The AWS SDK contains CommonJS dependencies
that make an ESM bundle fail during Lambda initialization with a dynamic
`require` error.

```sh
BUNDLE="/tmp/betterwakeup-lambda-$(git rev-parse --short HEAD)"
rm -rf "$BUNDLE"
mkdir -p "$BUNDLE"

pnpm dlx esbuild@0.25.12 server/src/lambda/runtime.ts \
  --bundle \
  --platform=node \
  --target=node22 \
  --format=cjs \
  --sourcemap \
  --sources-content=false \
  --outfile="$BUNDLE/index.js"

node -e '
  const deployed = require(process.argv[1]);
  if (typeof deployed.handler !== "function") process.exit(1);
' "$BUNDLE/index.js"
```

Do not add a `package.json` with `"type": "module"` to the bundle.

## 6. Review and deploy the CDK change

First use a template diff. For an application-only deployment, the diff must
change only the Lambda `Code` asset and its asset metadata. Stop if it changes
IAM, schedules, alarms, secrets, or any other resource.

```sh
cd infra

pnpm exec cdk diff BetterWakeUp-Api-dev \
  -c bwu:codeAssetPath="$BUNDLE" \
  --method template

pnpm exec cdk deploy BetterWakeUp-Api-dev \
  -c bwu:codeAssetPath="$BUNDLE" \
  --yes

cd ..
```

CloudFormation must finish with `UPDATE_COMPLETE`.

## 7. Prove the deployment

The health endpoint proves that Lambda can initialize and answer HTTP. It does
not open the database, so it cannot prove the repaired credential or migrated
schema.

```sh
curl --fail --silent --show-error \
  https://v2lss2uehl656cxcweqxjezyxi0pvqxw.lambda-url.us-east-2.on.aws/health

aws lambda get-function-configuration \
  --function-name betterwakeup-api-dev \
  --region us-east-2 \
  --query '{LastModified:LastModified,LastUpdateStatus:LastUpdateStatus}' \
  --output json
```

The health response must be `{"status":"ok"}`, and `LastUpdateStatus` must be
`Successful`.

Then open a development build, sign in, and load or refresh home. This is the
end-to-end database probe because it sends an authenticated
`GET /challenges/current`. Confirm its HTTP 200 in CloudWatch:

```sh
aws logs tail /aws/lambda/betterwakeup-api-dev \
  --since 10m \
  --format short \
  --region us-east-2 \
  | grep '"route":"/challenges/current"' \
  | tail
```

Do not accept `/health` alone as deployment proof. The authenticated route must
also return 200.

## 8. Clean up

```sh
unset DATABASE_URL DEPLOYED_DATABASE_URL
rm -rf "$BUNDLE"
git status --short
```

The final `git status` must be empty. Build output belongs in `/tmp`; never add a
Lambda bundle or decrypted connection string to the repository.

## Production stage

The first release ships from its own stage, `prod`, so the development stage
stays free to migrate and deploy at any time. Everything above applies with
these differences. Production holds real users' data, so the permission to
deploy without asking that covers development does not extend here.

| Item | Development | Production |
| --- | --- | --- |
| CloudFormation stack | `BetterWakeUp-Api-dev` | `BetterWakeUp-Api-prod` |
| Lambda function | `betterwakeup-api-dev` | `betterwakeup-api-prod` |
| Database parameter | `/betterwakeup/dev/secrets/database-url` | `/betterwakeup/prod/secrets/database-url` |
| CDK context | `bwu:stage=dev` (the `cdk.json` default) | `-c bwu:stage=prod` on every `cdk` command |
| Log group | deleted with the stack | retained when the stack is deleted |
| Reserved concurrency | none | 10 (`LAMBDA_RESERVED_CONCURRENCY`) |

The API URL and the Neon project for production are recorded in the table
below once they exist. Until then they are unknown, and nothing else in the
repository should name them.

| Item | Value |
| --- | --- |
| API URL | not deployed yet |
| Neon project | not created yet |

### One-time setup

1. **Raise the Lambda concurrency quota.** A new account's quota is 10, and
   Lambda refuses to reserve capacity unless 10 stay unreserved, so the
   production stack cannot deploy at 10. Request a higher value for
   `Concurrent executions` (quota code `L-B99A9384`) in Service Quotas for
   `us-east-2`, and wait for it to be granted before deploying:

   ```sh
   aws lambda get-account-settings --region us-east-2 --query 'AccountLimit.ConcurrentExecutions'
   ```

   The deployment may go ahead once this prints at least 20.
2. **Create a separate Neon project for production**, in `aws-us-east-2`, with
   its own role and password. A project of its own rather than a branch of the
   development one keeps the credentials, compute, and restore points apart.
   Record its project ID in the table above.
3. **Do not set `bwu:alertEmail`.** The first release has no alert address, so
   the alarms exist and evaluate in CloudWatch but notify nobody, and no budget
   is created. Check the alarms in the console after a release. The release that
   adds deposits requires an address again.

### Each deployment

Follow steps 1 to 8 above, substituting the production values from the table:

- Step 2 uses the production Neon project's ID and role.
- Step 3 writes `/betterwakeup/prod/secrets/database-url`.
- Step 4 runs against the production database. Migrate before deploying code
  that expects the schema, and keep every migration backward compatible with the
  previous release's code until that code is retired, because a store release
  cannot be rolled back on a user's phone.
- Step 6 passes `-c bwu:stage=prod` to both `cdk diff` and `cdk deploy`, and
  names `BetterWakeUp-Api-prod`. The first diff creates the whole stack, so
  review it as a creation. Later diffs must change only the Lambda `Code` asset.
- Step 7 uses the production URL and `betterwakeup-api-prod`. The authenticated
  probe needs a production build of the app, or a development build pointed at
  the production URL, since `/health` does not open the database.

Production has no payment provider, so the payment parameters
(`payment-provider-api-key` and `payment-webhook-secret`) stay unset, and the
funding and webhook routes are not mounted.

## Failure handling

- If the database probe reports password authentication failure, retrieve the
  current Neon connection string again. Do not reuse the previous Parameter
  Store value.
- If `/health` returns 502 after deployment, inspect initialization logs before
  touching the app:

  ```sh
  aws logs tail /aws/lambda/betterwakeup-api-dev \
    --since 10m \
    --format short \
    --region us-east-2
  ```

- If the authenticated route returns 401 after changing databases, the device
  may hold a session created in the previous database. Sign in again. The app
  clears a session the server refuses.
- If the authenticated route returns 500, use its CloudWatch request ID to find
  the failing database operation. Do not treat a healthy `/health` response as
  evidence that the database works.
