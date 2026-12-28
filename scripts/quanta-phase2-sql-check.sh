#!/usr/bin/env bash
# Requires EXISTING local PostgreSQL 17 tools and node-pg. No install, credentials,
# remote host, or live database. Uses a new temporary loopback-only test cluster.
set -euo pipefail
: "${QUANTA_TEST_PG_NATIVE:?Set to existing PostgreSQL native root with bin/initdb and bin/pg_ctl}"
: "${QUANTA_TEST_PG_MODULE:?Set to existing absolute path to the pg Node module}"
D="$(realpath "$QUANTA_TEST_PG_NATIVE")"
export QUANTA_TEST_PG_MODULE="$(realpath "$QUANTA_TEST_PG_MODULE")"
export LD_LIBRARY_PATH="$D/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
PGD="$(mktemp -d)"
PORT="$(node -e "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")"
export QUANTA_TEST_PORT="$PORT"
export QUANTA_TEST_CLUSTER="quanta_phase2_$(node -p 'require("crypto").randomBytes(12).toString("hex")')"
trap '"$D/bin/pg_ctl" -D "$PGD/data" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$PGD"' EXIT
"$D/bin/initdb" -D "$PGD/data" --username=postgres --auth=trust --no-locale --encoding=UTF8 >"$PGD/init.log"
"$D/bin/pg_ctl" -D "$PGD/data" -l "$PGD/server.log" -o "-c unix_socket_directories='' -c listen_addresses=127.0.0.1 -p $PORT -c cluster_name=$QUANTA_TEST_CLUSTER" -w start || { cat "$PGD/server.log"; exit 1; }
node "$(dirname "$0")/quanta-phase2-sql-check.cjs"
