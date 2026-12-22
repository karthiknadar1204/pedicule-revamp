import { readMigrationConfig } from "@repo/config";
import { connect } from "../src/connection";

const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
const project = process.argv[2];
if (
  !project ||
  !["localhost", "127.0.0.1"].includes(new URL(DATABASE_URL_UNPOOLED).hostname)
)
  throw new Error(
    "An isolated schedule test database and project are required",
  );
const db = connect(DATABASE_URL_UNPOOLED, 1);
try {
  const [row] =
    await db`insert into verification_challenges(workspace_id,project_id,hostname,method,value,verified_at,checked_at)
 select workspace_id,project_id,hostname,'dns',gen_random_uuid()::text,now(),now() from site_profiles
 where project_id=${project} and hostname='checks.invalid' returning id`;
  if (!row) throw new Error("Missing isolated test hostname");
} finally {
  await db.close();
}
