# 소울모리 · SOULMORI

쓰러질 때 남긴 영혼과 함께 이끼발 바위곰부터 폭풍의 각성 거수까지 여섯 단계에 도전하는 채널형 협동 브라우저 보스 레이드입니다. 보스의 공격을 대시로 피하고, 쓰러진 영혼을 회수해 전열을 다시 세웁니다.

[브라우저에서 플레이](https://byh-playground.github.io/bloom-soulmori/) · [v0.1.0 릴리스](https://github.com/byh-playground/bloom-soulmori/releases/tag/v0.1.0)

## 핵심 특징

- **#MultiplayerFirst · 자동 채널:** 같은 난이도의 진행 중인 레이드에 자동 합류합니다. 서버 비가용 시에만 로컬로 실행됩니다.
- **#SoulRecovery · 영혼 회수:** 한 번의 유효한 피격으로 쓰러진 영혼은 잔해로 남습니다. 내 본체만 청록색 ◆ 영혼체를 회수할 수 있습니다. 동료의 메인 영혼 옆에 2초간 머물면 동료가 자동 부활 5회를 되찾고 복귀합니다.
- **#AutoAttack · 이동과 대시:** 활은 사거리 안에서 자동으로 공격합니다. 보스 예고에 맞춰 자리를 잡고 대시로 피하세요.
- **#GearInheritance · 장비 성장:** 클리어 보상으로 장비를 얻고, 재료 장비의 수치를 계승해 다음 도전을 준비합니다.

## 조작

| 환경 | 이동 | 대시 |
| --- | --- | --- |
| PC | WASD / 방향키 | Space |
| 모바일 | 화면 조이스틱 | 화면 대시 버튼 |

## 로컬 실행

`npm ci && npm run serve:multiplayer`를 실행한 뒤 콘솔에 출력되는 로컬 URL을 서로 다른 브라우저 프로필에서 열면 동일 채널로 입장합니다. 정적 HTTP 서버로 열고 멀티 엔드포인트를 구성하지 않으면 로컬 폴백으로 실행됩니다. WebGL을 사용할 수 있는 최신 브라우저가 필요합니다.

[GameKit 기반 Worker 및 Pages 자동 배포](docs/multiplayer-deployment.md) · [GitHub Actions](.github/workflows/pages.yml)

[기획 및 검수 기준](docs/PRD.md) · [BLOOM GameKit](https://github.com/byh-playground/bloom-gamekit) · [BLOOM Reference](https://github.com/byh-playground/bloom-reference)

## 앱 설치

메인 화면 하단 **앱 설치**를 누르세요. iPhone/iPad는 Safari에서 **공유 → 홈 화면에 추가**를 선택하세요. 오프라인으로 플레이하려면 설치 후 온라인으로 다시 열어 레이드 화면까지 한 번 열어 두세요. 멀티플레이에는 연결이 필요합니다.

PWA 아이콘·manifest를 바꿀 때는 `npx playwright install chromium` 후 `npm run generate:pwa`, 생성물 검사는 `npm run check:pwa`를 사용합니다.

[확정 경기 리플레이와 운영 수집 범위](docs/PRD.md#확정-경기-리플레이) · [월드 게임 지표](https://bloom-world-admin.byh-playground.workers.dev/metrics?game=bloom-soulmori)
