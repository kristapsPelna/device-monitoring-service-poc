# Device monitor

A Node.js service that polls network devices over REST or gRPC and stores their latest status in PostgreSQL.

## Quick start

The first run requires Docker and an internet connection to download dependencies and build the service.

```sh
docker compose up --build
```

Open [device status](http://localhost:3000/devices/status) to see all five simulated devices or [Swagger UI](http://localhost:3000/docs) to manage them. The parking camera starts offline. The lobby camera randomly fails about 30% of requests.

Use `docker compose down` to stop the demo and keep its data. To start again without internet access, run `docker compose up --no-build --pull never`. Swagger UI is served locally.

### Show an outage and recovery

Once the edge router is `UP`, run this in another terminal to take it offline.

```sh
curl -X PUT http://localhost:4001/mode -H "Content-Type: application/json" -d '{"mode":"down"}'
```

Refresh the status page after about 15 seconds. The router should show `DOWN` with its last readings still visible. Repeat the command with `healthy` in place of `down` to bring it back, or use `flaky` to simulate an intermittent connection.

## Connect real devices

Stop the demo with `docker compose down`. Run `docker compose -p device-monitor-real up --build monitor` for a separate database without the simulator. Use the same project name to stop it with `docker compose -p device-monitor-real down`.

Use `POST /devices` in Swagger to register a device. Enter an HTTP or HTTPS base URL reachable from the monitor container, such as `http://192.168.1.20:8080`. Leave off `/health`, query strings and fragments. The monitor picks up changes on the next poll.

Compose binds ports to localhost. Keep access restricted because anyone who can reach the API can edit the list and direct requests to other hosts.

| Endpoint             | Purpose                                                       |
| -------------------- | ------------------------------------------------------------- |
| GET /devices/status  | Flat device records with state and diagnostics                |
| POST /devices        | Add a device                                                  |
| PATCH /devices/{id}  | Edit a device. Changing its address clears previous readings. |
| DELETE /devices/{id} | Remove the device and its readings                            |
| GET /health          | Check the service and database                                |

## Polling

The monitor checks up to 20 devices at a time. It starts a round every five seconds by default and waits for the previous round to finish if it takes longer.

The monitor sends an HTTP `GET /health` request to each device to discover its capabilities. For `{"protocol":"rest"}`, it calls `GET /diagnostics`. For `{"protocol":"grpc","port":50051}`, it calls [GetDiagnostics](proto/device.proto) over plaintext gRPC on the same host at the advertised port. [contract.ts](src/device-client/contract.ts) defines the response fields.

Health and diagnostics requests each get up to three attempts with a two-second timeout per attempt. If all health attempts fail, that counts as one failed round. A new device starts `UNKNOWN`. Three consecutive failed rounds mark it `DOWN`. One successful health check sets it to `UP` and resets the failure count.

Only the health check determines reachability. If diagnostics fail, the monitor keeps the previous readings. A checksum mismatch sets `checksumValid` to `false`. If the generator fails, the new readings are stored with `checksumValid` set to `null`.

## Logs and offline inspection

Run `docker compose logs -f monitor` to follow state changes. The monitor logs outages at `warn` and recoveries at `info`. Set `LOG_LEVEL=debug` in `.env` and run `docker compose up -d monitor` to see individual failed checks.

[GET /devices/status](http://localhost:3000/devices/status) reads the latest records from PostgreSQL without contacting the devices. Compare `lastCheckedAt` (last poll) with `lastSeenAt` (last successful health check). Check `lastError` for the latest failure.

PostgreSQL keeps one record per device. To inspect the demo data with the monitor stopped, start only the database and query it directly.

```sh
docker compose up -d --wait postgres
docker compose exec postgres psql -U postgres monitor -c "SELECT name, state, firmware_version, last_checked_at, last_seen_at, last_error FROM devices"
```

## Checksum binary

The monitor and simulator always run [checksum-binary/checksum-generator](checksum-binary/checksum-generator). It ships as a Node.js SHA-256 stub. Replace that file with the real Linux executable for your container's CPU and run `docker compose restart monitor simulator` for the demo or `docker compose -p device-monitor-real restart monitor` for real devices. Keep the file executable (`chmod +x checksum-binary/checksum-generator` on Unix). No rebuild or configuration change is needed.

The monitor runs the generator only after it receives diagnostics. The simulator needs it when creating devices, so a missing or broken executable prevents the simulator from starting. Use Docker for the real binary on Windows. Local Windows development runs the bundled script through Node.

[The adapter](src/checksum.ts) runs the generator once per checksum with no command-line arguments. It writes JSON to stdin with the fields in this order — `hardwareVersion`, `softwareVersion`, `firmwareVersion`, `status` — and reads the checksum from stdout. Each call has a five-second timeout. The monitor cancels active checks on shutdown.

## Development

Use Node.js 22.18+ and Docker. Stop the demo first to free the ports. Run `npm ci`, `docker compose -p device-monitor-dev up -d --wait postgres`, then `npm run dev`. Run `npm run simulator` in another terminal. Settings are in [.env.example](.env.example).

`npm test` starts a temporary PostgreSQL container. `npm test -- src` runs unit tests without Docker. Run `npm run typecheck` and `npm run lint` before submitting changes.
