# BLOOM Reference 린트 사본

원본: [BLOOM Reference / tools/bloom-lint](https://github.com/byh-playground/bloom-reference/tree/365673df8e16f0349908c8284fc6c9c65e08eb5d/tools/bloom-lint)

직접 수정하지 않는다. 원본을 먼저 변경한 뒤 새 고정 커밋에서 두 파일을 함께 가져온다.

- `npm run lint:bloom`: 로컬 변경 파일에 새 규칙 검사.
- `npm run lint:bloom -- --all`: 전수 스캔.
- 정책(설정·의존성·워크플로·공통 프리셋)을 바꾸면 PR에서도 자동으로 전체 스캔한다.
- 기존 `npm run check`와 게임 코드·배포 규칙은 그대로다.

가져온 파일의 SHA-256:
- `41b5a18a46aa7236f5c3c03b1f1a3c80b2ff4fbf9b50958f43184c4a4c69c746  preset.mjs`
- `d0dc24ebc504e8563fda3cf06b40332ec93c8b1639cad8c2af6c34334149b547  run.mjs`
