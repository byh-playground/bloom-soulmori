# 소울모리 멀티 서버 배포

## 구조

- GameKit v0.67.47 고정 배포물(해시: `gamekit.lock.json`)의 MultiplayerController, RegionInputRelay, RegionBatchJournal, ChannelDirectory, ChannelSeats, RelayRuntime 및 CloudflareRelayAdapter를 사용한다.
- 서버는 채널 자리 배정·참가 이벤트·확정 입력·불투명 체크포인트 전달만 한다. 게임 전투나 보상 로직은 없다.
- 기본 20 TPS 중앙 확정, 추가 예약 0틱, 동일 난이도당 8인 채널 2개, 순차 충원. 빈 전장은 초기화하며 마지막 연결 이후 상태 보존을 보장하지 않는다.
- 재접속은 기존 채널의 복구 자리(30초)를 사용한다. 서버가 준비되지 않은 새 입장만 로컬 실행한다. 만원/불일치/온라인 세션 실패는 로컬 폴백 사유가 아니다.
- 현재 60 TPS 전투 전체를 권위 틱당 3스텝 실행한다. GameKit 표시는 보간하며 권위 상태를 변경하지 않는다. 10/20 TPS 및 실기 성능 비교는 별도다.

## 로컬 검수

```sh
npm ci
npm run check
npm run serve:multiplayer
npm run check:worker
```

서버 콘솔에 표시된 URL을 서로 다른 브라우저 프로필에서 열고 같은 던전으로 입장한다. 개발용 `?relay=`는 localhost/127.0.0.1에서만 허용한다. 공개 클라이언트에는 서버 주소 입력 UI가 없다. 두 브라우저에서 동시에 이동·대시, 보스 HP 일치, 중도 합류와 이탈, 연결 중단 후 동일 참가자 복구, 서버 중지 후 새 입장 로컬 실행을 확인한다.

## 운영 인계 (dot)

1. main의 검수된 커밋을 체크아웃하고 `npm ci`, `npm run check`, `npm run check:worker`를 통과한다.
2. 사용자 Cloudflare 계정에서 `npx --yes wrangler@4.171.0 deploy`를 실행한다. `wrangler.toml`의 Durable Object binding 및 마이그레이션을 유지한다. 채널 수는 `SOULMORI_CHANNELS`, 신규 입장 허용은 `SOULMORI_ENABLED`로 관리한다.
3. 실제 배포된 HTTPS 주소의 `/health`가 `{"protocol":"soulmori-raid-1","available":true}`인지 확인한다. WSS 경로는 `/multiplayer`다. 확인된 주소만 `index.html`의 `soulmori-multiplayer-health` meta content에 넣는다. 임의 주소를 넣지 않는다.
4. 후보 페이지에서 브라우저 두 개의 공개 서버 합류·퇴장·복구를 검수하고 URL 설정 PR을 머지한 후 GitHub Pages를 확인한다. 배포 전에는 meta가 비어 있어 로컬 폴백으로 동작한다.
5. 공개 배포 결과와 실제 접속 수치, 채널 배정, Cloudflare 비용/한도, 모바일 실기 성능은 별도 검수로 기록한다. 치트 방지 서버 검증 및 영속 세계 저장은 이번 범위가 아니다.
