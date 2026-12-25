# 更新日志

## 0.1.0

- 首次发布 DooTask v2 插件「轻量招聘与面试看板（`recruiting`）」。
- 支持全要素职位管理（关联组织部门、招聘负责人、面试官团队、Markdown 安全渲染）与免登录公开招聘门户（`/apps/recruiting/careers`、`/apps/recruiting/j/<slug>`）。
- 完整 `?embed=1` 官网 iframe 嵌入模式，支持 `hideHeader` / `theme` / `lang` 透传、`ResizeObserver` 高度同步、投递成功事件回传、二维码与嵌入代码一键生成。
- 候选人 6 列阶段看板与列表视图切换、移动端分阶段色块卡片、60 秒一次性短链简历安全预览与下载、面试安排（机器人通知 + 一键创建 DooTask 面试待办）及结构化面评评分。
- 招聘漏斗分析看板与双工作表真 Excel（`.xlsx`）报表导出，首次启动幂等预置 3 个在招职位与 6 位演示候选人。
