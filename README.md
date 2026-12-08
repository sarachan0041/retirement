# Retirement

A personal finance tracker that runs in the browser and installs to the home screen.

- **Data**: saved on each device and synced to a separate *private* GitHub repo through a fine-grained token (Settings → Sync). No server.
- **Imports**: screenshots (on-device text recognition), PDF statements (Touch 'n Go, Maybank, CIMB and most banks), CSV, or pasted text. Nothing is uploaded.
- **Offline**: works without a connection once opened; changes sync when back online.

To ship an update: bump `CACHE` in `sw.js`, then push to `main`.
