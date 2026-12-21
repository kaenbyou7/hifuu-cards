# Hifuu Cards

## 前端设计

所有通用界面默认遵循 **Material Design 3 Expressive**。修改界面前先读 [ADR-003](docs/architecture-decisions.md#adr-003-通用界面遵循-material-3-expressive)，按功能选择 [Material 组件](https://m3.material.io/components)，优先复用项目现有组件和主题变量。偏离规范时说明具体理由。

卡牌和卡包的印刷、光照与手势允许独立设计。周围的导航、表单、筛选、菜单和对话框仍遵循上述要求，让注意力留在藏品上。

交付前在桌面和窄屏检查层级、触控区域、键盘焦点、返回与关闭、长文案及放大字号。动效尊重系统的减弱动态效果偏好。
