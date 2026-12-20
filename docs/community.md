# Community v1 단독 연습

## 별빛 광장 건물 편집

소울모리는 `community/manifest.json`에 규격 버전, 게임 ID, 표시명과 건물 맵 경로를 제공합니다. Community가 광장 내 배치와 상호작용을 담당합니다. 게임 진입점은 기존 `/bloom-soulmori/`입니다.

Tiled에서 `community/building.tmj`를 엽니다. 16픽셀 정사각 타일을 쓰는 5열 6행의 유한 직교 맵입니다. 외부 타일셋 `soul.tsj`는 같은 폴더의 `tiles0.png`를 참조합니다.

- `Walls`와 `Overhead`는 각각 벽과 주민 앞에 그릴 지붕을 담는 최상위 타일 레이어입니다.
- `Events`는 편집 화면에서 숨긴 오브젝트 레이어입니다. 편집할 때 눈 아이콘을 켜고 `Block`으로 통행을 막을 영역을, `Door`로 문 앞의 진입 영역을 지정합니다. 두 직사각형은 맵 왼쪽 위를 기준으로 배치합니다.

`npm run build:pages`는 매니페스트와 맵, 타일셋, 시트를 `_site/community/`에 복사합니다. 파일명을 바꾸면 참조 경로와 `scripts/build-pages.mjs`의 게시 목록을 함께 변경합니다.

## 단독 연습과 복귀

별빛 광장으로부터 열 때만 Community SDK의 창 생명주기 계약을 활성화합니다. 임베드 표시는 권한이 아닙니다. 부모 출처와 부모 Window, 버전, 문서 boot ID를 일치시킨 응답의 launch ID만 사용합니다. 정상 연결 뒤 기존 홈·로컬 레이드·보상 정산을 재사용합니다. 전투에서 복귀하면 기존 중도 종료 정산을 마친 뒤 부모에게 복귀를 보냅니다.

독립 실행의 진입·저장·서버 호환 버전은 바꾸지 않았습니다. 임베드 연습의 진행과 게스트 이름은 탭 안 별도 기록입니다. 연습 진행은 같은 launch의 문서 재로딩 동안만 이어집니다. 기기 효과음 설정은 공유합니다. 커뮤니티 파티, 매칭, 실시간 동기화, 인증, 독립 진행 기록으로의 합산은 제공하지 않습니다.

SDK 소비본은 `src/vendor/community/bridge.js`입니다. 소유 저장소는 [BLOOM Community](https://github.com/byh-playground/bloom-community)이며, 복제 구현 대신 동일 파일을 고정해 가져옵니다. 소비본과 원본의 SHA-256은 배포 PR에 기록합니다. 검수는 Community의 실제 두 앱 E2E를 사용합니다.

배포는 기존 Pages 워크플로를 따릅니다. 네트워크 버전과 Worker 입력판정은 건드리지 않았으므로 이미 맞는 릴레이를 재사용합니다. 이 Pages가 먼저 게시된 뒤 Community 포털에서 브리지를 켭니다.
