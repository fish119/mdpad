// ===================== 右栏「语法」静态提示 =====================
// 每条仅含名称与写法示例，示例以等宽字体原样展示。

export const SYNTAX_HELP: { name: string; example: string }[] = [
  { name: '标题（1~4 级）', example: '# 一级标题\n## 二级标题\n### 三级标题\n#### 四级标题' },
  { name: '粗体', example: '**粗体文字**' },
  { name: '斜体', example: '*斜体文字*' },
  { name: '删除线', example: '~~删除线文字~~' },
  { name: '行内代码', example: '`行内代码`' },
  { name: '代码块', example: '```\n代码块\n```' },
  { name: '链接', example: '[链接文字](note.md)' },
  { name: '无序列表', example: '- 第一项\n- 第二项' },
  { name: '有序列表', example: '1. 第一项\n2. 第二项' },
  { name: '任务列表', example: '- [ ] 待办事项\n- [x] 已完成事项' },
  { name: '引用', example: '> 引用文字' },
  { name: '表格', example: '| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |' },
  { name: '分隔线', example: '---' },
  { name: '图片', example: '![图片说明](图片路径.png)' },
]
