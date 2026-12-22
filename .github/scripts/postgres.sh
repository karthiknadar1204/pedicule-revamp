set -eu
export PATH="$(pg_config --bindir):$PATH"
cluster="$(mktemp -d)"
password="$(openssl rand -hex 32)"
printf '::add-mask::%s\n' "$password"
initdb -D "$cluster" -U pedicule_owner --auth-local=trust --auth-host=scram-sha-256 --pwfile=<(printf '%s\n' "$password") >/dev/null
openssl req -new -x509 -nodes -days 1 -subj /CN=localhost -keyout "$cluster/server.key" -out "$cluster/server.crt" 2>/dev/null
chmod 600 "$cluster/server.key"
pg_ctl -D "$cluster" -o "-p 55432 -h 127.0.0.1 -k $cluster -c ssl=on" -l "$cluster/server.log" -w start
for target in fresh upgrade; do
  createdb -h "$cluster" -p 55432 -U pedicule_owner "$target"
  url="postgresql://pedicule_owner:$password@127.0.0.1:55432/$target?sslmode=require"
  printf '::add-mask::%s\n' "$url"
  printf '%s=%s\n' "$target" "$url" >> "$GITHUB_OUTPUT"
done
printf 'cluster=%s\n' "$cluster" >> "$GITHUB_OUTPUT"
