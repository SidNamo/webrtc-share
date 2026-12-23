# WebRTC Share

[한국어](README.md) | [English](README.en.md)

A real-time service for sharing screens, voice and chat in the browser, with nothing to install.

## Purpose

The goal was a lightweight tool where sending a link is enough to start watching a screen together. The server only manages rooms and brokers connections. Screen and voice travel directly between participants' browsers, which reduces server load.

## Features

- Public and private rooms, passwords, invite links and reconnection
- Several participants sharing screens and audio at once
- Microphone voice, and DataChannel chat with a server fallback
- Host controls to remove participants and restrict microphone, screen and chat
- Resolution and FPS settings with live transfer statistics

## Architecture

```text
Browser A ◀── WebRTC (screen, voice, chat) ──▶ Browser B
     └────────── Socket.IO signaling ──────────┘
          Express server · rooms · (optional) coturn
```

## Technical challenges

- **Only necessary connections:** A connection is made when a viewer selects a sharer, which avoids unnecessary uploads.
- **Reconnection:** A session token restores the room and role after a dropped connection.
- **Network fallback:** TURN is used when a direct connection is blocked, and chat goes through the server when the DataChannel is unavailable.

## Tech stack

TypeScript, React, Vite, WebRTC, Socket.IO, Express, Docker

## Status

- [x] Screen, voice and chat sharing with room management
- [x] TURN setup and Docker deployment
- [x] Signaling integration tests

## TODO

- [ ] Evaluate an SFU architecture for large audiences
- [ ] Automated screen and voice sharing tests across browsers

## Requirements

- Node.js 24 or later and npm
- HTTPS or `localhost` for screen sharing and microphone access
- A recent version of Chrome or Edge is recommended. The browser and OS decide which audio options appear in the screen picker.

## Run locally

```bash
npm install
npm run dev
```

The development UI opens at `http://localhost:3000`. To build for production and run a single server:

```bash
npm run build
npm start
```

## Docker

```bash
cp .env.example .env
cp docker-compose.example.yml docker-compose.yml
docker compose up --build -d
```

The app runs at `http://localhost:4000`. `docker-compose.yml` is a local file for server-specific networks and settings, and Git ignores it.

## WebRTC connectivity

STUN helps browsers find a direct WebRTC path and is enabled by default. TURN is a fallback that relays media when corporate networks, symmetric NAT or strict firewalls block direct connections. Browsers still prefer a direct connection when TURN is configured.

A coturn-based TURN server is available through the Docker Compose `turn` profile. For external users, open a public IPv4 address with TCP/UDP port `3478` and the relay range `49160-49200` TCP/UDP. Cloudflare Tunnel does not proxy TURN traffic.

On a network that supports TURN, set these values in `.env` before starting:

```dotenv
COMPOSE_PROFILES=turn
TURN_URL=turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp
TURN_SECRET=replace-with-a-long-random-secret
TURN_REALM=turn.example.com
TURN_EXTERNAL_IP=203.0.113.10
```

## Configuration

| Variable | Description | Default |
| --- | --- | --- |
| `CLIENT_ORIGIN` | Additional allowed browser origins, separated by commas | None |
| `MAX_PARTICIPANTS` | Maximum participants per room, 2 to 50 | `10` |
| `STUN_URL` | STUN URLs used to find a direct path | 2 public STUN servers |
| `TURN_URL` | Optional TURN relay URLs | None |
| `TURN_SECRET` | TURN shared-secret authentication key | None |

## Limits

Screen sharing and voice use mesh WebRTC, not an SFU. Each sharer sends one stream to every viewer who selects their screen, so upload bandwidth and browser CPU use grow with the number of sharers and viewers. A user can watch one remote screen while sharing their own. Large audiences need an SFU-based media server.

## Verification

```bash
npm run build
npm test
```
