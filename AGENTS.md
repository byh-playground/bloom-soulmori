# Soulmori 개발 안내

작업 전 [BLOOM Reference AGENTS.md](https://github.com/byh-playground/bloom-reference/blob/main/AGENTS.md)와 [소울모리 PRD](docs/PRD.md)를 읽습니다. 프로젝트의 전투·진행 규칙은 PRD와 해당 모듈을 원본으로 사용합니다.

- 전투는 GameKit 입력과 고정 60 TPS를 사용합니다. 재질·조명·후처리는 레이드 렌더 경로에서 관리하고, 형상·타이밍·저장 규칙을 동시에 바꾸지 않습니다.
- GameKit 배포 파일은 수동 수정하지 않습니다. 교체 시 정확한 태그, 커밋 및 해시를 함께 올립니다.
- `npm ci`, `npm run check` 후 브라우저로 첫 진입과 영향받는 실제 장면을 확인합니다. PR에서 발표 버전과 검증 조건을 기록하고 별도로 배포 결과를 확인합니다.
