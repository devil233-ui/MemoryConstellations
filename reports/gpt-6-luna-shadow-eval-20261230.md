# `gpt-6-luna` 影子评测与成本分析报告（2026-12-30）

## 一、评测背景与方法

- **目标**：评估用 `sub2` 通道的 `gpt-6-luna` 替代或分流 MemoryConstellations（MC）现役后台模型（蚂蚁数科 `deepseek-v4.1-flash-1214`，下称 `ds-flash`）的真实效果、校验通过率、记忆质量与日均成本。
- **隔离方案**：基于 SQLite 在线备份快照 `/tmp/mc_shadow*.db` 运行全部真实提示词与校验器，写入校验全部包裹在 `SAVEPOINT ... ROLLBACK` 中，对线上 `sanctuary.db` 与配置 **零写入**。
- **协议兼容性**：实测 `sub2` 的 `/v1/chat/completions` 原生支持 `gpt-6-luna`（HTTP 200），且接受 `reasoning_effort`（`low` / `medium` / `high`），无需修改 MC 协议层。
- **真实单价基线**（实时查自 `sub2api` `usage_logs`）：

| 模型 | 未命中输入 / 1M | 缓存读 / 1M | 输出 / 1M |
| :--- | ---: | ---: | ---: |
| `gpt-6-luna` | `$0.1802` | `$0.0191` | `$0.6998` |
| `gpt-6.1-terra`（参考） | `$1.0000` | `$0.0500` | `$5.0000` |

> 另：同日 5 题同题横评（`terra-low` vs `luna-max`，T1/T3/T4/T5 四题均完成）实测 `terra-low` 速度更快（`17.82s` vs `31.56s`），但总加权费用 `luna-max` 仅为 `terra-low` 的约 **1/3**（`$0.001200` vs `$0.003990`），且 `luna-max` 在逻辑证明题上更严密（`40/40` vs `38.5/40`）。

---

## 二、前置探针：`gpt-6-luna` 思考档位差异

在 3 人排队约束题（「甲不在第一，乙不在最后，丙在甲前」，实际存在 `乙丙甲` 与 `丙乙甲` **两个合法解**）上测试三档 `reasoning_effort`：

| 档位 | 耗时 | 输出 token（含思考） | 结果判定 |
| :--- | ---: | ---: | :--- |
| `low` | `6,189 ms` | `9 (rsn=0)` | **答错**（给出 `丙甲乙`，把乙排最后违反约束） |
| `medium` | `6,075 ms` | `172 (rsn=112)` | **完全正确**（识别出全部两个合法解） |
| `high` | `8,295 ms` | `151 (rsn=81)` | **部分正确**（只给出 `丙乙甲`，漏掉一解） |

结论：`low` 档在多步约束下容易掉链子，因此第二轮全语义阶段评测采用 **`medium`** 档。

---

## 三、第一轮影子测试：`ds-flash` vs `luna-low`（12 题）

样本选取：`constellation_discovery`（2 `done` + 2 `needs_review`）、`constellation_admission`（1 `done` + 2 `needs_review`）、`fragment_classification`（3 `done`）、`episode_publish`（2 `done`）。

| 指标 | 现役 `ds-flash` | 影子 `luna-low` |
| :--- | ---: | ---: |
| 真实校验器通过率 | `8 / 12` | `8 / 12` |
| 合法 JSON 率 | `12 / 12` | `12 / 12` |
| 救回 `needs_review` | `1 / 4` | `1 / 4` |
| 平均耗时 | `2,381 ms` | `2,603 ms` |
| 总输入 token | `16,878` | `16,429` |
| 总输出 token（含思考） | `2,502 (rsn=1,870)` | `681 (rsn=74)` |

### 关键观察
- `fragment_classification`（3 题）：双方 `3/3` 完全一致（`links=1 / 2 / 1`）。
- `constellation_discovery` 的 2 道 `needs_review`（`#66747`、`#66695`）：双方撞上**完全相同的校验器拒收**（`constellation_discovery_name_not_in_evidence`、`constellation_discovery_name_invalid`）。这证明 MC 后台的 `needs_review` 大头源自**规则闸门与提示词约束**，而非单靠换模型能消除。
- `constellation_admission` `#66817`：`luna-low` 在 `1.4s / 22 tok` 下正确挂到父节点 `p=1114`（`contained`）；`ds-flash` 消耗 `6.3s / 734 tok` 判为 `rejected`。
- `episode_publish`（2 题标题）：`ds-flash` 标题更贴近具体事件与人设口吻；`luna-low` 偏干瘪概括。

---

## 四、第二轮全语义阶段影子测试：`ds-flash` vs `luna-medium`（12 题）

样本选取：`scribe`（3 批近期真实聊天，`messages_processed >= 4`）、`profile_facts`（2 `done`）、`node_review`（3 `done`）、`episode_publish`（2 `done`）、`constellation_admission`（2 `needs_review`：`#66817`、`#66805`）。

| 指标 | 现役 `ds-flash` | 影子 `luna-medium` |
| :--- | ---: | ---: |
| `scribe` 审核干净率 | `3 / 3`（产 `6` 条，`0` 拒） | `3 / 3`（产 `5` 条，`0` 拒） |
| `profile_facts` 通过率 | `2 / 2` | `2 / 2` |
| `node_review` 通过率 | `3 / 3` | `3 / 3` |
| `episode_publish` 通过率 | `2 / 2` | `2 / 2` |
| `constellation_admission` 救回率 | `0 / 2` | **`1 / 2`** |
| 非 `scribe` 任务总通过率 | `7 / 9`（`json=9/9`） | **`8 / 9`**（`json=9/9`） |
| 平均耗时 | `3,995 ms` | `4,612 ms` |
| 总输出 token（含思考） | **`6,038 (rsn=4,407)`** | **`1,777 (rsn=143)`** |

### 分阶段质量对比
1. **`scribe`（源头抽取）—— `luna-medium` 更干净稳定**
   - `run#6478`（12 条聊天）：语义几乎一致，`ds-flash` 消耗 `2,914` 思考 token / `17.9s`，`luna-medium` 仅 `215` token / `5.0s`（`rsn=0`）。
   - `run#6472`（Pixiv 推送）：`ds-flash` 多抽了一条“图片超过 20 MiB 需以文件格式发送”的传输噪音；`luna-medium` 主动滤掉，只留画师更新与作品信息。
2. **`profile_facts`（画像提炼）—— 旗鼓相当**
   - `#66753` 双方均输出 600+ 字完整画像；`luna-medium` 更聚焦长期偏好与游戏机制，`ds-flash` 多保留了日常闲聊梗。
3. **`node_review`（挂载判定）—— 基本一致，存在 1 题分歧**
   - `#66825`（同为 `supported`）、`#66800`（同为 `rejected`）；`#66799` 上 `ds-flash` 思考 `1,088` token 判 `rejected`，`luna-medium` `0` 思考判 `supported`。
4. **`episode_publish`（情节记忆正文与标题）—— `ds-flash` 明显更准（关键短板）**
   - `#66815`：`ds-flash` 保留精确时间 **`12-28 22:09` / `22:40`** 及关键根因 **`两个空数组`**；`luna-medium` **丢失了“两个空数组”**。
   - `#66713`：`ds-flash` 保留 **`15:22` → `15:25`** 精确时序；`luna-medium` **抹掉具体时分，且将先后顺序写反**（把“先补记、后批评”写成“devil 批评……鲸屿随后补记”）。
5. **`constellation_admission`（星座准入 `needs_review`）—— `luna-medium` 更稳**
   - `#66817`：`luna-medium` 思考 `76` token 合理判为 `rejected` 并过校验；`ds-flash` 两题均因漏填 `parentEntityId` 被拦（`0/2`）。

---

## 五、日耗估算与落地建议

按 MC 近 3 天真实调用量（约 `1,595` 次/天、`2.36M in/天`，按 0 缓存命中保守估算）：

- **`luna-low`**：输入 `2.36M × $0.1802 ≈ $0.425` + 输出 `0.125M × $0.6998 ≈ $0.087` ≈ **`$0.51 / 天`**（约 `$15 / 月` 等效额度）。
- **`luna-medium`**：输入 `2.48M × $0.1802 ≈ $0.450` + 输出 `0.236M × $0.6998 ≈ $0.165` ≈ **`$0.61 / 天`**（约 `$18 / 月` 等效额度）。

### 综合建议
1. **不建议整套切到 `gpt-6-luna`**：
   - `episode_publish` 必须留在 `ds-flash`，避免丢失时间戳、技术根因细节或颠倒事件先后顺序；
   - `sub2` 是主聊天共用的双号 OAuth 池，塞入每天约 `1,600` 次后台调用会挤占 5h/7d 额度与并发窗口，增加风控与限流风险。
2. **如需后续分流降本或止住思考抽风**：
   - 优先只考虑将 **`scribe`**（去噪更好、避免单批近 3,000 rsn token 抽风）与 **`constellation_admission`**（`needs_review` 拒收率更低）分流到 `gpt-6-luna` `medium`。
   - 当前蚂蚁数科 `ds-flash` 独立运行稳定且不干扰主链路，保持现状最为稳妥。
