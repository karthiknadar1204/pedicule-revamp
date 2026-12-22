set -eu
export PATH="$(pg_config --bindir):$PATH"
cluster="$(mktemp -d)"
password="$(openssl rand -hex 32)"
printf '::add-mask::%s\n' "$password"
initdb -D "$cluster" -U pedicule_owner --auth-local=trust --auth-host=scram-sha-256 --pwfile=<(printf '%s\n' "$password") >/dev/null
openssl req -new -x509 -nodes -days 1 -subj /CN=localhost -keyout "$cluster/server.key" -out "$cluster/server.crt" 2>/dev/null
chmod 600 "$cluster/server.key"
pg_ctl -D "$cluster" -o "-p 55432 -h 127.0.0.1 -k $cluster -c ssl=on" -l "$cluster/server.log" -w start
printf 'cluster=%s\n' "$cluster" >> "$GITHUB_OUTPUT"
for target in fresh upgrade; do
  createdb -h "$cluster" -p 55432 -U pedicule_owner "$target"
done
owner="postgresql://pedicule_owner:$password@127.0.0.1:55432"
export DATABASE_URL_UNPOOLED="$owner/fresh?sslmode=require"
bun packages/db/src/provision.ts "$cluster/runtime.env"
runtime="$(sed -n 's/^DATABASE_URL=//p' "$cluster/runtime.env")"
test -n "$runtime"
bun packages/db/src/provision.ts "$cluster/worker.env" worker
worker="$(sed -n 's/^WORKER_DATABASE_URL=//p' "$cluster/worker.env")"
test -n "$worker"
output() {
  printf '::add-mask::%s\n' "$2"
  printf '%s=%s\n' "$1" "$2" >> "$GITHUB_OUTPUT"
}
output fresh "$DATABASE_URL_UNPOOLED"
output upgrade "$owner/upgrade?sslmode=require"
output runtime "$runtime"
output worker "$worker"
output upgrade_runtime "${runtime%/*}/upgrade?sslmode=require"
