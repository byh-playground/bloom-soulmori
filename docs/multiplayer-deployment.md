# 소울모리 멀티 서버 배포

이 브랜치의 Worker 배포는 [30 TPS 검수판](#30-tps-검수판)을 따른다. 아래 v0.1.2와 v0.1.1 절은 기존 운영 환경의 기록이다.

## 롤백 운영 전환 (v0.1.2 기록)

- Play Pages는 기존 `main` 게시 흐름과 Stable pin을 유지한다. 신규 Worker `soulmori-rollback-relay` / `soulmori-raid-2`를 따로 올린 뒤 실제 `/health`를 확인하고 새 클라이언트에만 연결한다. 기존 `soulmori-relay` / v1 Worker를 덮어쓰지 않는다.
- GameKit v0.67.49를 정확한 배포 커밋과 해시로 고정한다. 20 TPS 서버 확정·60 TPS 전투 유지. 예약 창 8틱·리드 5틱·예측 한도 7틱. 공개 회선에서 1틱 예약은 지연으로 거절되어 조정했다. 늦은 대시는 다른 틱으로 옮기지 않는다. 참가자별 입력과 공개 보스 전투 판정은 클라이언트에 유지한다.
- 합류·재접속은 예측이 아닌 확정 체크포인트를 준다. 늦은 기증자용 입력 저널은 최대 240틱(20 TPS에서 12초) 및 2 MiB로 제한한다. 동일 구간의 되감기에서 그대로인 아처·투사체를 재사용한다. 뒤집힌 예측 종료는 보상이나 결과를 만들지 않는다.
- 실제 WebSocket 2인 입력·재접속, 브라우저 게임 화면과 확정 상태, 늦은 대시 및 예측 승리 번복을 검수한 뒤 실제 공개 Worker를 체크한다. 아래 v0.1.1 기록은 당시 배포 기준이다.

- 운영 Worker: [공개 상태 확인](https://soulmori-rollback-relay.byh-playground.workers.dev/health), 배포 ID `41e3571f-e318-49bd-96e2-f960a7d07935`. 공개 WSS에서 입력 확정, 중도 합류·재접속·퇴장, 9번째 참가자의 다음 채널 배정을 검수했다.
- 이미 열려 있는 v0.1.1 탭은 기존 Worker를 계속 사용한다. 새 버전으로 새로고침하면 기존 온라인 전투는 이어지지 않는다. 같은 버전 내 재접속과 구분한다. 버전을 되돌릴 때도 같은 제약이 있다.

## v0.1.1 구조

- GameKit v0.67.47 고정 배포물(해시: `gamekit.lock.json`)의 MultiplayerController, RegionInputRelay, RegionBatchJournal, ChannelDirectory, ChannelSeats, RelayRuntime 및 CloudflareRelayAdapter를 사용한다.
- 서버는 채널 자리 배정·참가 이벤트·확정 입력·불투명 체크포인트 전달만 한다. 게임 전투나 보상 로직은 없다.
- 기본 20 TPS 중앙 확정, 추가 예약 0틱, 동일 난이도당 8인 채널 2개, 순차 충원. 빈 전장은 초기화하며 마지막 연결 이후 상태 보존을 보장하지 않는다.
- 재접속은 기존 채널의 복구 자리(30초)를 사용한다. 서버가 준비되지 않은 새 입장만 로컬 실행한다. 만원/불일치/온라인 세션 실패는 로컬 폴백 사유가 아니다.
- 당시 60 TPS 전투 전체를 권위 틱당 3스텝 실행했다. GameKit 표시는 보간하며 권위 상태를 변경하지 않았다. 10/20 TPS 및 실기 성능 비교는 별도다.

## 로컬 검수

```sh
npm ci
npm run check
npm run serve:multiplayer
npm run check:worker
```

서버 콘솔에 표시된 URL을 서로 다른 브라우저 프로필에서 열고 같은 던전으로 입장한다. 개발용 `?relay=`는 localhost/127.0.0.1에서만 허용한다. 공개 클라이언트에는 서버 주소 입력 UI가 없다. 두 브라우저에서 동시에 이동·대시, 보스 HP 일치, 중도 합류와 이탈, 연결 중단 후 동일 참가자 복구, 서버 중지 후 새 입장 로컬 실행을 확인한다.

## Worker 런타임 검수

Node 중계 테스트 외에 실제 Cloudflare 로컬 런타임으로 WebSocket의 바이너리 입력이 전달되는지 검수한다. 실행 중인 로컬 Worker에 대해 아래를 별도 터미널에서 실행한다.

```sh
npx --yes wrangler@4.171.0 dev --local
SOULMORI_WORKER_TEST_URL=http://127.0.0.1:8787 node --test test/raid-channel.test.js
```

Worker 소켓은 바이너리 입력을 `ArrayBuffer`로 받도록 지정한다. 2026년 3월 이후 호환 날짜에서는 기본값이 `Blob`이다. 공개 검수에서 서버 비가용 폴백을 시험할 때는 운영 서버를 중지하지 않고 테스트 클라이언트에만 상태 응답을 모의한다.

## 운영 인계 (dot)

1. main의 검수된 커밋을 체크아웃하고 `npm ci`, `npm run check`, `npm run check:worker`를 통과한다.
2. 사용자 Cloudflare 계정에서 `npx --yes wrangler@4.171.0 deploy`를 실행한다. `wrangler.toml`의 Durable Object binding 및 마이그레이션을 유지한다. 채널 수는 `SOULMORI_CHANNELS`, 신규 입장 허용은 `SOULMORI_ENABLED`로 관리한다.
3. 실제 배포된 HTTPS 주소의 `/health`가 `{"protocol":"soulmori-raid-2","available":true}`인지 확인한다. WSS 경로는 `/multiplayer`다. 확인된 주소만 `index.html`의 `soulmori-multiplayer-health` meta content에 넣는다. 임의 주소를 넣지 않는다.
4. 후보 페이지에서 브라우저 두 개의 공개 서버 합류·퇴장·복구를 검수하고 URL 설정 PR을 머지한 후 GitHub Pages를 확인한다. 배포 전에는 meta가 비어 있어 로컬 폴백으로 동작한다.
5. 공개 배포 결과와 실제 접속 수치, 채널 배정, Cloudflare 비용/한도, 모바일 실기 성능은 별도 검수로 기록한다. 치트 방지 서버 검증 및 영속 세계 저장은 이번 범위가 아니다.

## 개발 검수 기록

- 기준: v0.1.1 후보 커밋 `ffd305e5fb806833fa07edd5833df32ca1e89acb`, [Actions 실행](https://github.com/byh-playground/bloom-soulmori/actions/runs/48553697203).
- 정적 검사·테스트 7/7·Pages 빌드 PASS. 실제 Node WebSocket으로 중도 합류, 입력 확정, 동일 채널 재접속, 퇴장, 비가용 폴백과 8→9번째 채널 배정을 확인했다.
- 실제 Chromium 2개, localhost, 480×320 창, SwiftShader 및 개발용 5 FPS 표시 상한(논리 틱 독립). 신규 입장: 7번 권위 틱 체크포인트와 18개 확정 배치, 두 브라우저의 137번째 권위 틱(전투 411틱) 전체 체크포인트 일치 및 보스 HP 15,440. 단절 후 동일 참가자 복원: 263번째 권위 틱 전체 체크포인트 일치, 보스 HP 14,068. 고의 퇴장 후 나머지 전투 유지 PASS. 시드는 서버 생성값이며 이 검수는 성능·실기 측정이 아니다.
- Worker dry-run PASS, 번들 303.96 KiB / gzip 73.88 KiB, Durable Object binding 확인. 실제 Cloudflare 배포·공개 멀티 연결·8인 실기 부하·독립 검수자 검토는 미실행이다.
- 보상 저장은 기존 원자적 시도 티켓을 유지한다. 온라인 보상 자격은 본인/소유 영혼 피해 기여 및 미탈락으로 정했다. 온라인 보스 완주 후 보상 지급/중복 거절의 전체 브라우저 장시간 시나리오는 별도 검수 대상이다.
- 일회성 브라우저 검수 도구 및 포맷 진단 명령은 제거했다. 반복 가능한 WebSocket 채널 검수는 `npm test`에 유지한다.

## v0.1.1 운영 배포 기록

- Cloudflare Worker: [`soulmori-relay`](https://soulmori-relay.byh-playground.workers.dev/health), 버전 `18e7d901-cb39-4027-ae9e-91dcb85a32d6`. 전용 SQLite Durable Object `SOULMORI_ROOM` (`SoulmoriRoom`, 마이그레이션 `v1`), 기존 게임 Worker 변경 없음.
- 공개 `/health`와 실제 WSS 검수 통과: 중도 합류, 입력 확정, 동일 채널 재접속, 퇴장, 8인 충원 후 9번째 참가자의 다음 채널 배정. 부하·모바일 실기 측정은 별도다.

## 30 TPS 검수판

기존 Pages와 v1/v2 Worker는 유지한다. 이 브랜치는 후보 GameKit 번들을 포함하므로 정식 SDK pin으로 교체하기 전에는 `build:pages`의 체크섬 검사를 통과하지 않으며, 해시 검사를 끄지 않는다.

1. 별도 작업 디렉터리에서 PR 브랜치를 열어 `npm ci`와 `npm run check`를 실행한다. 변경을 커밋하고 원격 PR 브랜치에 푸시한다.
2. `npx --yes wrangler@4.171.0 deploy --config wrangler.preview.toml --dry-run`으로 검수용 Worker 이름과 SQLite DO를 확인한다. 기존 네이버 Cloudflare 로그인으로 `--dry-run`을 빼고 검수용 Worker를 배포한다. Worker의 `/health`와 `/multiplayer`를 확인한다.
3. PR 브랜치의 게임을 `npm run serve:multiplayer`로 실행한다. localhost 주소의 `relay` 쿼리에 검수 Worker의 절대 `/health` URL을 넣고 온라인 레이드에 입장한다. 공개 클라이언트는 GitHub Pages의 정식 SDK 검사와 게시 절차를 따른다.
4. 조작 시 서버 응답 전 첫 전투 단계의 상태와 첫 화면 반영을 비교한다. 이동·대시·해제, 늦은 대시의 위치·충돌·피격 되감기, 같은 확정 틱의 2인 상태, 재접속, 폴백, 보상 1회를 확인한다. 전투 TPS, 입력 IPS, 렌더 FPS, 서버 확정 전송률과 입력 지연은 따로 적는다.

- [검수용 중계 상태](https://soulmori-instant-relay.byh-playground.workers.dev/health) · 프로토콜 `soulmori-raid-3`.
- [GameKit 후보 커밋](https://github.com/byh-playground/bloom-gamekit/commit/784b33873c30d3661005e049f6c040d98849f930)에서 공식 빌드로 만든 `multiplayer.js`를 사용했다. SHA-256 `5acacd37ecefe9f2d80ec266ac996341c90587666f2738946532018a67c1c0f7`. 예측 창 끝에서 받은 입력도 보관하고 해당 틱이 열리면 적용한다.

### 공개 Worker와 실기 입력

Worker 배포 `5a8c59af-9a7f-41b4-90a6-a6f8446a6ecd`에서 측정했다. Windows Chrome 159.0.8154.58, GTX 1660 Ti(D3D11), 960×640에서 1단계 온라인 레이드에 입장했다. 입력 시작은 Chrome 키 이벤트, 전투 반영은 로컬 전투 틱 실행 완료, 화면 반영은 해당 렌더 프레임의 Chrome 컴포지터 표시 시각으로 측정했다.

| 지표 | 6.91초 실측 |
| --- | ---: |
| 전투 TPS | 로컬 30.1 / 확정 30.0 |
| 입력 IPS | 1.7 (입력 변경 12건, 제출 지연 0.2–2.2ms) |
| 렌더 FPS | 59.9 |
| 서버 확정 배치 | 초당 20.0개, 138개 연속 1·2틱 교대 |

12건 모두 서버 예약 응답(165.0–168.4ms) 전에 요청한 바로 다음 로컬 전투 틱에 적용됐다. 아래 표는 실제 캐릭터 조작이 화면에 반영된 표본의 중앙값이다. 부활 대기 중 해제 1건은 화면 비교에서 제외했다.

| 입력 | 표본 | 입력 → 전투 | 입력 → 화면 |
| --- | ---: | ---: | ---: |
| 이동 | 4 | 7.0ms | 17.6ms |
| 대시 | 4 | 12.9ms | 40.6ms |
| 해제 | 3 | 29.8ms | 37.8ms |

### 지연·지터 검수

- 같은 PC의 Chrome 두 프로필(480×320, 검수용 5 FPS)과 로컬 Node WSS로 시드 3477829188의 1단계에 입장했다. FIFO 지연은 양방향 37–82ms였다. 두 플레이어의 이동·대시·해제가 각각 요청한 틱에 확정됐다. 추가로 460ms 지연한 대시는 요청 틱 164에서 `late`로 거절됐다. 같은 틱의 전체 체크포인트가 합류 후 29건, 대시 정정 후 29건, 같은 채널과 참가자 ID로 재접속한 뒤 30건 일치했다. 마지막 20개 확정 배치도 1·2틱 교대였다.
- 같은 GPU에서 실제 레이드 장면을 GameKit 롤백으로 재실행했다. 늦은 대시를 제거한 뒤 위치 z가 11.317에서 12.098로, 충돌 간격이 0에서 0.880으로, SLAM 피격 HP가 100에서 20으로 정정됐다. 두 장면 모두 직접 권위 재생한 전체 체크포인트와 일치했다.
- 실제 Chrome과 로컬 WSS에 양방향 FIFO 20–60ms 지연을 주고, 시드 42와 검수용 고공격력 활로 정상 클리어했다. 장비 3개와 정복 기록 1개를 IndexedDB 트랜잭션 1회로 저장했고 새로고침 후 같은 기록을 확인했다. 새 프로필에서 `/health`에 비가용 응답을 주자 로컬 티켓으로 시작했다.
