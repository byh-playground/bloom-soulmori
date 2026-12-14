# 멀티 빌드 호환 검수

멀티 구조 또는 결정론 코드가 바뀌었을 때만 실행한다. [BLOOM Reference 공통 실행기](https://github.com/byh-playground/bloom-reference/tree/3fad958fd1f68ef8a218cb4e822060e17e7805e6/tools/multiplayer-qa)를 고정 커밋에서 가져오며, 브라우저 실행은 PR CI에 넣지 않는다.

## 실행

최초 준비는 `npm ci`와 `npx playwright install chromium`이다. 이후 저장소 루트에서 한 명령으로 확인한다.

```sh
npm run qa:multiplayer -- --baseline f57d65250edce8717bd9b0a62c902ba5a04c1555
```

- 위 명령은 지정한 구 커밋과 현재 작업 트리의 새 클라이언트를 비교한다. 기본 구 커밋도 같은 값이라 `npm run qa:multiplayer`만 실행해도 된다. Git 이력이 얕으면 기준 커밋이 들어올 만큼 `git fetch --deepen=32` 후 재시도한다.
- 두 빌드를 커밋에 고정하려면 `--candidate <커밋>`도 지정한다. 두 경우 모두 중계 서버는 현재 체크아웃의 코드로 띄운다.
- 먼저 새 빌드의 실제 렌더·입장을 검수한다(기본 디버그 5Hz). 이후 혼용 비교에서만 브라우저 실행기의 로컬 페이지 라우팅으로 GPU 준비와 그리기를 격리한다. 체크포인트·키 입력·WebSocket·확정틱 경로는 실제 게임 코드 그대로다. 첫 렌더 검수에 원래 표시 설정을 쓰려면 `--full-render`, GPU 없는 격리 검수기에서는 `--software-webgl`을 사용한다. Chromium 경로는 `--browser-executable <경로>`로 명시할 수 있다.

## 통과 조건

1. 각 클라이언트가 다른 localhost origin에서 같은 로컬 중계 서버의 한 방에 들어가 서로 다른 자리를 받는다. 브라우저에서 loopback 이외의 HTTP/WebSocket 요청을 차단하며 운영 서버나 실사용자 프로필을 사용하지 않는다.
2. 각 브라우저에 실제 이동 키를 보내고, 확정된 입력 축과 몸체 위치 이동을 확인한다.
3. 이동 후 및 두 클라이언트를 차례로 새로고침한 뒤마다 같은 확정틱의 체크포인트 해시가 일치해야 한다. 재접속할 때 자리 ID도 그대로여야 한다.
4. 실패 시 0이 아닌 종료 코드와 실패 단계가 출력된다. 상태 불일치에는 확정틱과 양쪽 해시를 표시한다.

이 검수는 브라우저·WebSocket·입력·확정 상태·재접속 검수다. 실제 인터넷 5인 부하, GPU 프레임 시간, 장시간 던전 밸런스는 검수 범위에 포함하지 않는다.
