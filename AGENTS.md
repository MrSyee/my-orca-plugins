# AGENTS.md

## Git 작업 규칙

- 각 작업은 `main` 브랜치에서 직접 수정하지 말고, 작업별로 새 브랜치와 별도 git worktree를 생성해서 진행한다.
- 하나의 브랜치/워크트리에는 하나의 작업(feature/fix/chore)만 담고, 서로 다른 기능 변경을 섞지 않는다.
- 작업이 끝나면 PR 없이 `main` 브랜치에 직접 머지하고 `origin/main`에 푸시한다.
- `main` 이력에서 feature별 변경이 한눈에 구분되도록, 머지할 때는 feature 단위 커밋 메시지가 남게 squash 커밋 또는 머지 커밋을 사용한다.
- `main` 반영과 푸시가 끝나면 작업용 워크트리와 로컬(및 필요 시 원격) 작업 브랜치를 정리한다.

## 검증

- `shared/`를 수정했다면 `node scripts/sync-shared.mjs`로 동기화하고 `node scripts/sync-shared.mjs --check`를 확인한다.
- 수정한 플러그인 폴더에서 아래 검증을 통과시킨다.
  - `orca plugin validate .`
  - `orca plugin test .`
  - `npx -p typescript tsc -p .`
