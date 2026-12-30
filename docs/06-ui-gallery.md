# 新版 UI 图集与视觉规范

界面使用内置 ImageGen 生成，覆盖桌面 Web、移动 H5 和管理后台。示例资料、院区、金额、倒计时和状态仅用于设计评审。实际页面细节按 [交互规格](02-ux-spec.md) 与 [业务规则](07-accompaniment.md) 实现。

## 08 · 患者筛选、查看档案与订金

![患者筛选、查看档案与订金](../ui/08-h5-book-a-companion.png)

院区筛选、已审核档案和已获接单时的模拟订金页。免费义工预约直接进入确认。图示金额仅用于说明第三方陪诊流程，试点免平台费，未开放真实支付。

## 09 · 确认汇合、聊天与共享流程

![确认汇合、聊天与共享流程](../ui/09-h5-live-companion-session.png)

确认后的默认会合点和私聊、陪诊员编辑、患者实时只读。查看联系方式前，双方分别授权本人资料。

## 10 · 多院区入驻与护照临时授权

![多院区入驻与护照临时授权](../ui/10-h5-profile-and-passport-access.png)

服务者多院区入驻、患者重新认证后授权、陪诊员短时查看。图中遮罩字段均为合成占位，实际默认只展示姓名、证件类型和尾四位中的已授权字段。影像另行启用与授权。

## 12 · 桌面 Web 陪诊工位

![桌面 Web 陪诊工位](../ui/12-web-companion-workspace.png)

桌面并排展示本单清单、会合、聊天和授权。患者视图使用相同布局并关闭流程写操作。工作台正式实现的顶部导航选中 My bookings。

## 11 · 后台资料审核与默认流程管理

![后台资料审核与默认流程管理](../ui/11-admin-companion-review.png)

审核后台列表与资料抽屉。图中院区、价格和人员均为独立示例，实际待审核列表只含待审核记录，模拟订金按有效报价规则计算并校验。

## 13 · 后台模板继承和发布

![后台模板继承和发布](../ui/13-admin-flow-templates.png)

后台全局、医院和院区三层模板。右侧显示当前生效来源，左侧编辑草稿。发布后用于新确认订单，已有订单保留当时的快照。

## 组件与响应式规则

| 项目 | 实现要求 |
| --- | --- |
| 界面基础 | 正文 `#142735`，背景 `#F7F9F8`，主按钮 `#00635F`，浅强调背景 `#E8F5F1`，卡片圆角 12px。英文默认，可切中文。院区地标保留正式中文 |
| 响应式 | 桌面双栏布局，流程与聊天可同时查看。H5 单列切换订单内会合、聊天和流程。输入框兼顾软键盘与安全区，主要触控区至少 44×44px |
| 状态 | 金额状态、预约状态、会合状态、流程版本和授权分别呈现。过期、失联或权限未知时锁定私人信息并提示重连 |
| 流程编辑 | 编辑器显示草稿、保存、冲突和结束锁定。步骤增删、排序提供键盘可达方式。患者端保留更新人及时间，读屏轻量播报版本变化 |
| 护照查看 | 不提供下载、打印和分享按钮。遮罩和水印使用受控视图。授权提示明确网页无法保证拦截截图。到期、撤回、退出、退后台和结束的画面行为单独验收 |
| 后台 | UmiJS 4 布局包含用户、义工和兼职陪诊、医院、院区、流程、审计。列排序与筛选结果由 API 控制，回收站及恢复按权限单独呈现 |
| 可访问性 | 状态配文字及形状，清晰焦点和正确弹层顺序，支持读屏和放大。 [WCAG 2.2](https://www.w3.org/TR/WCAG22/) |

## 原始生成提示词

<details>
<summary>患者筛选、查看档案与订金</summary>

```text
Use case: ui-mockup. High fidelity three-screen mobile H5 storyboard for CarePath Guangzhou, a hospital companion booking web app. 3:2 landscape design board, three full-height smartphone viewport panels with no device frame, white backdrop. Dark ink #142735, dark teal #00635F, mint #E8F5F1, warm white #F7F9F8, fine dividers, 12px corner radius, modern accessible system sans, minimal simple line icons. Panel 1 heading “Find a companion”, dropdown “Hospital campus” value “Nansha Campus”, category controls “Free volunteer” and “Paid companion” with Paid selected, one crisp result “Alex C.” with “Profile reviewed”, “Nansha Campus”, chips “Check-in”, “Clinic navigation”, “Languages not listed”, “AI translation available”, button “View profile”. Panel 2 title “Companion profile”, name “Alex C.”, sections “Service campuses” with “Nansha Campus” and “Another campus · example”, “Skills”, “Support case” with “Find the lab after check-in”, “Example case”, “CNY 80 / hour · Example rate”, button “Request booking”. Panel 3 heading “Booking deposit”, show “Slot accepted”, “Nansha Campus”, “Example service total CNY 160.00”, “Deposit today CNY 40.00”, “Applied to service total”, “View cancellation terms”, button “Continue to payment”. Small helper “Meeting point and chat open after confirmation”. Use short readable English text verbatim, no claims of live integration or official logos, fictional data, no real IDs, no extra captions.
```

</details>

<details>
<summary>确认汇合、聊天与共享流程</summary>

```text
Use case: ui-mockup. Three mobile web screens for CarePath Guangzhou, same design system as a professional bilingual hospital navigation app: ink #142735, teal #00635F, mint #E8F5F1, pale warm white #F7F9F8, precise clean sans, generous but compact spacing, fine dividers, 12px corner radius, no phone frames. Landscape 3:2, three equal tall aligned panels. Panel 1 heading “Visit chat”, status “Confirmed”, meeting card title “Meeting point” and label “Outpatient lobby · Example”, “View contacts” text button, two short bubbles “I’m at the lobby.” and “I’ll meet you there.”, input “Message your companion” and send icon. Panel 2 heading “Edit visit plan”, small “Companion view” label, list with three rows “Check in”, “Find the examination desk”, “Collect the report”, each a handle and discreet edit icon. Buttons “Add step” and “Save changes”. Panel 3 heading “Your visit plan”, label “Patient view”, small tag “Updated just now”, top timeline action “Check in” labelled “In progress”, next “Find the examination desk”, then “Collect the report”, a short link “Back to chat”. View-only patient screen with no edit or drag affordance. Font precision, clean operational app, no real places beyond an example, no patient names, no medical results, no brand logos beyond text, no decorative headings outside app.
```

</details>

<details>
<summary>多院区入驻与护照临时授权</summary>

```text
Use case: ui-mockup. Three polished mobile H5 surfaces side by side on a warm white 3:2 board, unframed authentic viewport screens. Product CarePath Guangzhou, muted ink #142735, accessible dark teal #00635F, mint #E8F5F1, warm white #F7F9F8, neutral dividers, 12px radius, crisp system sans. Left “Join as a companion” form with “Service campuses”, two chips “Nansha Campus” and “Example campus”, “Add campus”, sections “Skills & bio”, “Support cases”, “Languages (optional)”, “Service rate”, button “Submit for review”. Center “Passport access”, badge “Patient view”, “Share with your assigned companion”, “For this visit only”, “Expires after 5 minutes”, an unchecked choice “Show document image”, primary “Verify and grant access”, secondary “Keep private”. Right “Temporary passport view”, chip “Companion view”, abstract passport detail panel with masked placeholders only and diagonal visible micro watermark “EXAMPLE · SESSION 042”, countdown text “04:32 remaining”, annotation “Access ends with the visit”, and button “Close passport view”. The passport is visibly synthetic: no portrait, numbers, barcode, flag, real identity or actual MRZ. No claims of screenshot blocking. Keep English copy concise and readable. No footer decoration or official logos.
```

</details>

<details>
<summary>桌面 Web 陪诊工位</summary>

```text
Use case: ui-mockup. One clean production-fidelity desktop web workspace for CarePath Guangzhou, a bilingual hospital companion booking portal. 3:2 landscape, straight-on app screenshot filling the whole frame, no physical device. Use dark ink #142735, warm white #F7F9F8, strong dark teal #00635F, mist mint #E8F5F1, subtle gray borders, 12px corner radius, calm highly legible contemporary system sans. Header “CarePath Guangzhou”, simple navigation “Find a companion”, “My bookings”, “Profile”, language “EN / 中文”. Page title “Accompaniment workspace”, example status “In progress”, subheading “Nansha Campus · Example visit”. Two-column layout. Left “Visit plan”, pill “Companion view”, editable neatly numbered rows “Check in”, “Find the examination desk”, “Collect the report”; button “Add step” and primary “Save changes”. Small row “Patients see updates live”. Right “Visit chat”, card “Meeting point” and “Outpatient lobby · Example”, understated “View contacts”, small two-chat bubbles “I’m near the service desk.” and “I’ll meet you there.”, input “Send a message”. Below “Passport access” label “Not shared”, link “Request access”. Do not display real names, patient data, ID numbers, payment amounts, decorative charts, third-party logos or fake hospital integration. No extra text beyond the planned UI.
```

</details>

<details>
<summary>后台资料审核与默认流程管理</summary>

```text
Use case: ui-mockup. One top-quality desktop admin UI screenshot (3:2 wide landscape, full-bleed straight-on screen) for CarePath Guangzhou. A restrained professional operations console, dark ink #142735, warm-white #F7F9F8, teal #00635F, soft mint #E8F5F1, fine dividers, 12px corner radius, clean legible system sans. Narrow fixed left navigation, entries exactly “Users”, “Companions”, “Hospitals”, “Campuses”, “Flow templates”, “Audit log”. “Companions” selected. Main title “Companion review”, tabs “Pending” and “Approved”, search “Search by name or campus”, a simple compact list with headers “Name”, “Type”, “Campuses”, “Status”. Two example rows “Alex C.”, “Paid companion”, “2 campuses”, “Pending”; “Mei L.”, “Volunteer”, “1 campus”, “Approved”. Right drawer, title “Review application”, fields “Service campuses”, “Skills and cases”, “Languages · optional”, “Rate and deposit”, then buttons “Request changes” and “Approve”. On sidebar lower discrete “Default outpatient flow” link beneath Flow templates, no pretend market metrics, no personal identifying numbers. Full app composition with evidence ordering, crisp copy, original styling, not a clone of a commercial dashboard, no official logo.
```

</details>

<details>
<summary>后台模板继承和发布</summary>

```text
Use case: ui-mockup. Create one crisp full-bleed desktop admin application screenshot, landscape 3:2, for CarePath Guangzhou. Modern operational admin, warm white #F7F9F8, dark ink #142735, accessible dark teal #00635F, pale mint #E8F5F1, fine lines and system sans-serif typography. Dark sidebar exactly “Users”, “Companions”, “Hospitals”, “Campuses”, “Flow templates”, “Audit log”, with “Flow templates” active. Main heading “Flow templates”, tabs “Default template”, “Hospital override”, “Campus preview”, Hospital override selected. Left working column label “Hospital template · Draft” and quiet note “Based on default v3”. Compact editable rows “Information desk”, “Identity check”, “Check in”, “Consultation”, “Tests and reports”, each with drag handle and subtle edit and remove buttons. Footer “Add step”, “Save draft”, dark teal “Publish version”. Right context card “Effective template”, an inheritance stack “Campus override” as “None”, “Hospital template” as “Published v2”, “Global default” as “Published v3”. Below it concisely read “New bookings use the published version” and link “Preview for campus”. Clean legible modern professional admin UI, no real patient data or hospital names, no ornate illustration, no graphs, no unrelated badge. Exact English labels wherever possible, no captions outside app.
```

</details>

## 早期概念留档

[全流程桌面初版](../ui/01-desktop-visit.png) · [全流程 H5 与 OCR 初版](../ui/02-h5-visit-and-ocr.png) · [档案与缴费初版](../ui/03-h5-profile-payment-follow-up.png) · [医院步骤初版](../ui/04-h5-hospital-booking-tests.png) · [支付概念初版](../ui/05-h5-payment-concepts.png) · [陪诊申请初版](../ui/06-h5-accompaniment-request.png) · [陪诊档案初版](../ui/07-h5-accompaniment-volunteer-profile.png)
