# BLOOM Reference 린트 사본

원본: [BLOOM Reference / tools/bloom-lint](https://github.com/byh-playground/bloom-reference/tree/91af6915b9be1c167bb17a2b920e03c5c18d4fd8/tools/bloom-lint)

직접 수정하지 않는다. 원본을 먼저 변경한 뒤 새 고정 커밋에서 두 파일을 함께 가져온다.

- `npm run lint:bloom`: 로컬 변경 파일에 새 규칙 검사.
- `npm run lint:bloom -- --all`: 전수 스캔.
- 전수 리팩터링 작업 중에는 PR에서 전체 스캔을 적용한다.
- 기존 `npm run check`와 게임 코드·배포 규칙은 그대로다.

가져온 파일의 SHA-256:
- `c634d81a987fbbe05676f650bdd90b62b04c9ee973ce32b7f1f06962f18bf4fc  preset.mjs`
- `7d15d32adf1ff819ce53dd990128b2f0c510b77b4c02ea910eee16cc75dbcd8e  run.mjs`
