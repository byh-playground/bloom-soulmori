# BLOOM Reference 린트 사본

원본: [BLOOM Reference / tools/bloom-lint](https://github.com/byh-playground/bloom-reference/tree/8ba1b069a453410c829178dcdef9f0297fcc8b1c/tools/bloom-lint)

직접 수정하지 않는다. 원본을 먼저 변경한 뒤 새 고정 커밋에서 두 파일을 함께 가져온다.

- `npm run lint:bloom`: 로컬 변경 파일에 새 규칙 검사.
- `npm run lint:bloom -- --all`: 전수 스캔.
- 전수 리팩터링 작업 중에는 PR에서 전체 스캔을 적용한다.
- 기존 `npm run check`와 게임 코드·배포 규칙은 그대로다.

가져온 파일의 SHA-256:
- `3249da889df373788fd79ccca7cfa13e756a3aa63c5f9faf7400618cc04c889d  preset.mjs`
- `7d15d32adf1ff819ce53dd990128b2f0c510b77b4c02ea910eee16cc75dbcd8e  run.mjs`
