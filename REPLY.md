Hey Boss,

The PoC is ready.
Run "docker compose up --build" to run the service and open http://localhost:3000/docs to see the API documentation.
Five simulated devices are included and more can be added and existing ones adjusted via the API, so you can try it without the actual hardware.

Run it once before the show while you have internet access and make sure you have Docker installed.

The service retries failed requests to avoid false alarms, logs when devices go offline or come back online, and keeps the latest diagnostics in PostgreSQL for offline inspection.

See the README.md for details on how to simulate outages and recoveries, connect real devices, and inspect the database.

The demo uses a temporary checksum generator. Please send me the device API docs and the actual checksum binary when available so I can verify both integrations with the real hardware.

Best,
Kristaps
