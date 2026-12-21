# Community 신전과 게임 연동

## 별빛 광장의 입체 신전

광장은 소울모리의 `community/hd.json`에서 규격 버전 3, SDK 버전 2, 게임 ID, 이름, 건물과 실내 파일명을 읽습니다. `building.json`이 입체 면과 출입구를 제공하고, `building.png`는 각 면의 픽셀 재질을 담습니다. 광장 배치와 카메라, 투영, 조명은 Community가 관리합니다.

- `scripts/build-community.mjs`의 재질과 면을 수정한 뒤 저장소 루트에서 `node scripts/build-community.mjs`를 실행합니다. 산출물 두 파일도 함께 저장합니다.
- 건물 북서쪽 지면이 원점입니다. x는 동쪽, y는 남쪽, z는 높이입니다. 바닥은 168×67.2이고 남쪽 문 앞의 진입 영역은 [67.2, 67.2, 33.6, 33.6]입니다.
- 면의 정점은 텍스처의 좌상·우상·우하·좌하 순서입니다. UV는 시트 안의 x, y, 너비, 높이이며 단위는 픽셀입니다. 창과 보석 등에는 발광 강도 `light`를 지정합니다.
- `npm run build:pages`로 `_site/community/`를 확인합니다. 기존 공개 광장의 교체가 완료될 때까지 이전 맵 파일도 게시합니다. HD 광장은 이전 맵으로 전환하지 않습니다.

## 실내 리소스

실내는 `scripts/build-interior.mjs`에서 편집합니다. 저장소 루트에서 `npx playwright install chromium` 후 `node scripts/build-interior.mjs`로 `community/interior.json`과 `floor.png`, `hall.png`, `icons.png`를 재생성하고 함께 커밋합니다. 빌드 서버에서는 생성한 파일을 복사합니다.

## 신전에서 열기

`community/hd.json`의 `actions`에 소울모리가 제공하는 장판의 ID, 이름, 표시 방식을 지정합니다. 실제 실행 가능한 조합은 `src/community/session.js`에서 등록합니다. 장판의 위치, 크기, 색상과 아이콘은 실내 파일이 소유합니다. Community는 같은 출처의 게임 문서를 열고 SDK로 선택한 동작과 표시 방식을 전달합니다. 각 문서의 boot ID와 현재 launch ID, 메시지 출처, 발신 창과 버전이 일치해야 합니다. 게임이 직접 열린 경우에는 기존 홈을 표시합니다.

- `panel`의 `equipment`, `help`, `showcase`는 각각 실제 장비 관리와 합성, 도움말, 전투 시연입니다. 패널 닫기 요청이 저장과 겹치면 성공적으로 저장한 뒤 복귀합니다.
- `game`의 `solo`는 로컬로 시작합니다. `multi`는 독립 앱과 같은 온라인 연결과 매칭을 사용합니다. 서버가 없거나 버전이 맞지 않으면 오류를 표시하고, 로컬 전투를 생성하지 않습니다.
- 새 도전은 현재 진행 단계에서 시작합니다. 진행 중인 도전은 같은 모드에서 원래 단계와 ID로 이어갑니다. 다른 모드로 들어오면 기록을 유지하고 해당 장판을 안내합니다. 전투 중 나가기는 기존 정산이 끝난 뒤 복귀를 요청합니다.

## 저장과 검수

직접 접속과 신전 입장은 같은 브라우저 프로필과 출처에서 같은 저장소를 사용합니다. 진행과 장비는 IndexedDB의 `soulmori-v1`, 닉네임은 기존 `soulmori` 게스트 프로필을 사용합니다. 온라인 좌석은 게임의 기존 탭별 세션 규칙을 따릅니다. 마을 파티를 자동으로 같은 레이드에 배정하지 않습니다.

SDK 소비본은 `src/vendor/community/bridge.js`입니다. [BLOOM Community](https://github.com/byh-playground/bloom-community)의 원본과 일치하는지 확인하고 두 실제 앱으로 장판 개방, 패널 닫기, 싱글·멀티 입장과 복귀를 검수합니다. 로컬에서는 게임 URL의 `relay` 값에 로컬 릴레이의 `/health` 주소를 지정할 수 있습니다. 운영 주소에서는 이 설정을 받지 않습니다.

## 패널과 배포 빌드

장비·합성 패널의 세로 스크롤은 `#app-content`에서 처리합니다. 보관함과 합성 목록 위에서 시작한 스와이프도 같은 본문을 이동합니다. 짧은 창에서는 하단 작업 버튼을 본문과 함께 스크롤해 목록을 가리지 않습니다.

`npm run build:pages`는 브라우저 진입 파일을 `_site/src/app`에 생성합니다. 메뉴와 전투 모듈을 분리하고 보스와 온라인 전송 코드는 필요할 때 불러옵니다. Three.js, 공통 SDK와 해시가 고정된 Worker 경로는 유지합니다. 개발용 원본은 기존처럼 ESM으로 실행됩니다. 배포 검수는 `_site`로 진행합니다.
