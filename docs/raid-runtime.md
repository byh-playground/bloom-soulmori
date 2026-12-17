# 레이드 실행 구조

`src/raid/mount-raid.js`는 장면 준비 → 월드와 전투 준비 → 화면과 세션 시작 순서만 조립한다. 각 `raid-mount-*.js`는 자신이 연결하는 소유자만 이름으로 받고, 틱·입력·렌더 콜백에는 전체 상태를 넘기지 않는다. 콜백이 호출하는 작은 기능과 레이드별 상태만 해당 모듈에 넣는다.

| 책임        | 구현 경계                                                                         | 소유하거나 읽는 것                                                         |
| ----------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 온라인 중계 | `raid-online-runtime.js`, `raid-network-simulation.js`                            | 세션 시작·입장, 초기화·복원·틱 명령; 킬 판정은 전투 쪽에 남긴다.           |
| 순서와 기록 | `raid-combat-actions.js`, `raid-world-checkpoint.js`                              | 확정틱, 캐릭터·보스·화살 상태, 스냅샷 복원 순서.                           |
| 엔티티      | `raid-population-ports.js`, `raid-archer-factory.js`, `raid-arrow-projectiles.js` | 로컬 좌석과 몸체, 영혼의 리그 재사용, 레이드별 화살 풀과 순번.             |
| 루팅        | `raid-loot-confirmation.js`                                                       | 예측과 확정 이력. 확정 경계가 지나기 전에는 장비를 저장하지 않는다.        |
| 화면        | `raid-frame-painter.js`, `raid-offline-loop.js`, `raid-online-view.js`            | 보간, 화면·HUD·이펙트. 월드 위치를 다시 계산하거나 서버를 대신하지 않는다. |

## 연결 규칙

- 재접속·롤백으로 갈아끼울 수 있는 값은 `readPlayer()`, `readPlayerId()`처럼 그때 읽는다. 레이드 수명 동안 같은 인스턴스인 장면·레지스트리·컬렉션은 구성 시 넘겨도 된다.
- 상태를 바꿔야 하면 해당 소유자의 명시된 동작(예: `replacePlayer()`, `rewindLootHistory()`)을 호출한다. 새 동작을 넣는다고 전체 상태 참조를 넘기지 않는다.
- 온라인의 멤버십·입력 스텝·루팅 스테이징은 순서를 보존한다. 복원 중 임시로 설정하는 플래그는 예외가 나도 `finally`에서 해제한다.
- 런타임 구조만 바꿀 때는 같은 확정틱에서 이전/새 빌드의 상태가 같은지 확인한다. 입장과 이동뿐 아니라 같은 자리 재접속, 룸 전환 및 확정 뒤 루팅도 확인한다. 화면 비교와 배포 헬스 검사는 상태 비교를 대체하지 않는다.

## 결정론 린트 범위

- 고정 틱 전투 단계·명령, 경로/충돌·돌진 계산은 `src/raid/simulation/`, `src/dungeon/simulation/`에 둔다. 이 아래 새 모듈도 결정론 검사에 자동 포함된다. 시간은 확정틱·틱 시계, 난수는 시드 입력을 사용한다.
- 배경·입자·GPU 표시, DOM/HUD, 연결 시계와 RTT는 시뮬레이션 밖에 둔다. 시뮬레이션은 렌더/아트 구현을 가져오지 않고, 화면이 순수 계산을 가져간다. 예를 들어 화살 충돌과 표시가 `simulation/arrow-arc.js`의 동일 궤적을 사용한다.
- 이 린트는 직접 시계 호출과 직접 모듈 의존성을 검사한다. 동일 입력의 실제 결정론은 확정틱 상태·재접속 비교로 따로 검증한다.

구·신 빌드의 이동·같은 확정틱·재접속은 [로컬 멀티 호환 검수](./multiplayer-compatibility-qa.md)의 한 명령으로 반복 실행한다.

## UI first paint

Before connecting to the relay, prepare the live boss-call node in its real HUD tree under the loading cover. Its dungeon-hidden parent must participate in layout during warm-up. Use the same renderer for normal and danger variants, then restore the original state before play. The WebGL fence does not verify DOM paint. Validate the first boss warning with one GPU-rendered game and four unrendered clients; report frame gaps and post-step tick backlog separately.

Prepaint the existing result dialog under the same loading cover. Keep it inert, then restore its hidden state without calling settlement, save or focus. Check the first result frame separately from combat frames because gameplay drawing has already stopped. The fixed boss-loot browser smoke also checks that the result dialog had layout under the loader and never took focus during preparation.

## 온라인 실행 경계

실제 온라인 던전의 기본 경로는 `start-projected-raid.js`다. `raid-worker-runtime.js`가 중계 소켓과 `raid-headless-world.js`의 전투·멤버십·루팅·체크포인트를 돌린다. 기능 스위치 대신 GameKit의 실행 환경 선택을 쓴다. 인라인 폴백도 같은 런타임과 동일한 명령을 사용한다.

- 입력은 유지 방향과 눌림 엣지를 순서 있는 한 메시지로 넘긴다. 큐에 들어갔다는 반환값은 입력 수락을 뜻하지 않는다. 실제 중계 수락은 워커가 판단하고, 재접속 세대의 이전 입력은 폐기한다.
- `raid-worker-frame.js`의 고정 크기 바이너리 메일박스에는 포즈·표시 수치만 있다. 방 또는 액터 세대 변경은 순서가 보장되는 경계 메시지로 전달되며, 서로 다른 세대의 프레임은 화면에 적용하지 않는다. 아바타의 내 예측 포즈는 즉시, 다른 액터는 GameKit의 표시 시계로 보간한다.
- 피격·충돌 효과와 표시 정보는 스냅샷을 통해 복사하지 않는다. 시스템 시계와 렌더 FPS는 시뮬레이션 틱을 변경하지 않는다. 전체 체크포인트는 릴레이 재접속·롤백의 기존 경로에서만 쓰며, 로컬 검수 URL은 지정된 확정틱 한 건만 명시적으로 요청할 수 있다.
- 보상 메시지는 확정 경계 뒤에만 보내고 메인의 기존 저장·결과 UI가 한 번만 반영한다. 씬 전환과 네트워크 재접속은 독립된 세대로 처리한다.
