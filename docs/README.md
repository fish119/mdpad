# docs 目录索引

| 位置 | 是什么 | 何时读 |
| --- | --- | --- |
| `workflow.md` | 协作流程与文档原则（只留决策，不留过程） | 开发前 |
| `requirements/` | 需求池（inbox / todo / non-goals） | 规划时 |
| `releases/` | 版本卡：当前版 = 冻结范围与状态；历史版 = 拍板、裁决与发布记录 | 当前版开发中；历史追溯 |
| `tasks/` | 重车道任务卡（版本验收后删除，由 Git 保留） | 执行期 |
| `checklists/pre-release.md` | 发布检查清单（只有模板） | 发布时 |

已删除的归档、复盘、证据、审查报告、设计稿用 Git 历史追溯：`git log --all --oneline -- <path>` 找到提交，再 `git show <commit>:<path>`。
