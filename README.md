# WebRTC Share

[한국어](README.md) | [English](README.en.md)

설치 없이 브라우저에서 화면, 음성, 채팅을 공유하는 실시간 서비스입니다.

## 프로젝트 목적

링크만 보내면 바로 화면을 함께 볼 수 있는 가벼운 도구를 목표로 했습니다. 서버는 방 관리와 연결 중개만 맡고, 화면과 음성은 참가자 브라우저 사이에서 직접 전송해 서버 부하를 줄입니다.

## 주요 기능

- 공개·비공개 방, 비밀번호, 초대 링크, 재접속
- 여러 참가자의 동시 화면 공유와 공유 오디오
- 마이크 음성, DataChannel 채팅과 서버 대체 경로
- 방장의 참가자 추방, 마이크·화면·채팅 제한
- 해상도·FPS 설정과 실시간 전송 통계

## 구조

```text
브라우저 A ◀── WebRTC (화면·음성·채팅) ──▶ 브라우저 B
     └────── Socket.IO 시그널링 ──────┘
              Express 서버 · 방 관리 · (선택) coturn
```

## 기술적으로 다룬 문제

- **필요한 연결만 생성:** 시청자가 공유자를 선택할 때 연결해 불필요한 업로드를 줄입니다.
- **재접속:** 연결이 끊겨도 세션 토큰으로 방과 역할을 복구합니다.
- **네트워크 대체:** 직접 연결이 막히면 TURN으로, DataChannel이 안 되면 서버로 채팅을 전달합니다.

## 기술 스택

TypeScript, React, Vite, WebRTC, Socket.IO, Express, Docker

## 진행도

- [x] 화면·음성·채팅 공유와 방 관리
- [x] TURN 구성과 Docker 배포
- [x] 시그널링 통합 테스트

## TODO

- [ ] 대규모 시청을 위한 SFU 구조 검토
- [ ] 브라우저별 화면·음성 공유 자동 테스트

## Requirements

- Node.js 24 이상과 npm
- 화면 공유와 마이크에는 HTTPS 또는 `localhost` 접속이 필요합니다.
- 최신 Chrome 또는 Edge를 권장합니다. 화면 선택창의 오디오 옵션은 브라우저와 OS가 결정합니다.

## Run Locally

```bash
npm install
npm run dev
```

개발 화면은 `http://localhost:3000`에서 열립니다. 프로덕션 빌드와 단일 서버 실행은 다음과 같습니다.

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

앱은 `http://localhost:4000`에서 실행됩니다. `docker-compose.yml`은 서버별 네트워크와 설정을 위한 로컬 파일이며 Git에서 제외됩니다.

## WebRTC Connectivity

STUN은 브라우저가 직접 WebRTC 연결 경로를 찾도록 돕고, 기본적으로 활성화됩니다. TURN은 직접 연결이 막힌 회사망, 대칭 NAT, 엄격한 방화벽 환경에서 미디어를 중계하는 fallback입니다. TURN을 설정해도 직접 연결이 가능하면 브라우저가 직접 연결을 우선합니다.

coturn 기반 TURN 서버는 Docker Compose `turn` 프로필로 제공됩니다. 외부 사용자가 이용하려면 공인 IPv4와 `3478` TCP/UDP, relay 포트 범위 `49160-49200` TCP/UDP를 인터넷에 열어야 합니다. Cloudflare Tunnel은 TURN 트래픽을 프록시하지 않습니다.

TURN을 사용할 수 있는 네트워크에서는 `.env`에 다음 값을 설정한 뒤 실행합니다.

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
| `CLIENT_ORIGIN` | 추가로 허용할 브라우저 Origin 목록, 쉼표로 구분 | 없음 |
| `MAX_PARTICIPANTS` | 방당 최대 인원, 2~50 | `10` |
| `STUN_URL` | 직접 연결 경로 탐색에 사용할 STUN URL 목록 | 공개 STUN 서버 2개 |
| `TURN_URL` | 선택적 TURN relay URL 목록 | 없음 |
| `TURN_SECRET` | TURN shared-secret 인증 키 | 없음 |

## Limits

화면 공유와 음성은 SFU가 아닌 Mesh WebRTC입니다. 각 화면 공유자는 자신의 화면을 선택한 시청자마다 스트림을 하나씩 전송하므로, 동시 공유자와 시청자가 늘수록 업로드 대역폭과 브라우저 CPU 사용량이 증가합니다. 한 사용자는 원격 화면 하나를 선택해 보면서 자신의 화면을 동시에 공유할 수 있습니다. 대규모 동시 시청에는 SFU 기반 미디어 서버가 필요합니다.

## Verification

```bash
npm run build
npm test
```
