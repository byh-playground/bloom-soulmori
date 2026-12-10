# 소울모리 · SOULMORI

쓰러질 때 남긴 영혼과 함께 천공의 거수에 다시 도전하는 브라우저 보스 레이드입니다. 보스의 공격을 대시로 피하고, 쓰러진 영혼을 회수해 전열을 다시 세웁니다.

[브라우저에서 플레이](https://byh-playground.github.io/bloom-soulmori/) · [v0.1.0 릴리스](https://github.com/byh-playground/bloom-soulmori/releases/tag/v0.1.0)

## 핵심 특징

- **#SoulRecovery · 영혼 회수:** 한 번의 유효한 피격으로 쓰러진 영혼은 잔해로 남습니다. 가까이 다가가면 같은 영혼을 다시 전투에 합류시킬 수 있습니다.
- **#AutoAttack · 이동과 대시:** 활은 사거리 안에서 자동으로 공격합니다. 보스 예고에 맞춰 자리를 잡고 대시로 피하세요.
- **#GearInheritance · 장비 성장:** 클리어 보상으로 장비를 얻고, 재료 장비의 수치를 계승해 다음 도전을 준비합니다.

## 조작

| 환경 | 이동 | 대시 |
| --- | --- | --- |
| PC | WASD / 방향키 | Space |
| 모바일 | 화면 조이스틱 | 화면 대시 버튼 |

## 로컬 실행

프로젝트 루트에서 `python -m http.server 8080`을 실행하고 브라우저에서 `http://localhost:8080`을 엽니다. WebGL을 사용할 수 있는 최신 브라우저가 필요합니다. 저장과 모듈 로딩은 HTTP 환경을 기준으로 합니다.

[기획 및 검수 기준](docs/PRD.md) · [BLOOM GameKit](https://github.com/byh-playground/bloom-gamekit) · [BLOOM Reference](https://github.com/byh-playground/bloom-reference)
