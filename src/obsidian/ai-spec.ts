import type { RecraftSettings } from '../core';

export type CardSpecMode = 'prompt' | 'format';
type SpecSettings = Pick<RecraftSettings, 'cardTemplate' | 'headingAliases' | 'projectField'
  | 'currentProject' | 'copyCurrentProject'>;

const instructions = [
  '请把我提供的材料整理成可在 Obsidian 中使用的 Recraft 闪卡。沿用材料的语言。如果还没有材料，先请我提供。',
  '',
  '## 如何选题',
  '- 先找出以后需要解释、判断或实际应用的知识。只保留有复习价值的内容，不按段落机械出题，也不凑数量。',
  '- 一卡一问。写明必要的场景和约束，让人离开原文也能作答。题面和提示都不要泄露结论。',
  '- 优先问原因、方案取舍、故障诊断、易错辨析或如何迁移到新场景。能用具体情境提问时，少用泛泛的“介绍一下”。',
  '- 答案先给结论，再说明理由、适用条件或反例。只依据材料，不编造事实、案例或来源。证据不足时列为待确认项。',
  '- 合并重复问题。若提供了已有卡片，优先提出修订建议。只有明确要求修订时，才修改原卡。',
].join('\n');

const delivery = [
  '## 交付方式',
  '- 用简短、可检索的知识点命名文件，例如“重读与主动回忆.md”。同名文件不要覆盖。',
  '- 已获写入授权时，在指定目录逐张创建文件。否则每张卡单列文件名和完整 Markdown 代码块，文件名和外层围栏不写进文件。',
  '- 最后附一份简短清单，列出新建、修订、合并或待确认的内容。清单放在卡片之外。',
].join('\n');

export function buildCardSpec(settings: SpecSettings, mode: CardSpecMode = 'prompt'): string {
  const { headingAliases: headings, projectField, cardTemplate } = settings;
  const project = settings.copyCurrentProject ? settings.currentProject.trim() : '';
  const layered = cardTemplate === 'layered';
  const example = mode === 'prompt';
  const format = [
    '## Recraft Markdown 格式',
    '一个 .md 文件一张卡。文件从 YAML frontmatter 开始，正文沿用下方二级标题，题面和答案之间保留独占一行的 ---。代码放进围栏代码块。',
    '新卡默认只写 sr_id 和 sr_status 两个 sr_* 属性。仅在我明确指定重点卡时加上 sr_priority: high。用 uuidgen 或 crypto.randomUUID() 为每张卡生成不同的 UUID，替换占位符。无法生成时省略 sr_id，提醒我回到 Recraft 主页补齐 ID。',
    '新卡一律使用 sr_status: draft。不要写入 sr_due、sr_state、sr_learning_step、sr_log 等 FSRS 调度与历史字段。',
    '修订已有卡片时保留原 sr_id、sr_status、复习数据和其他属性，只改需要修订的内容。',
    project
      ? '新卡沿用下方 ' + projectField + ' 属性中的项目，除非我另有指定。'
      : '只有我指定了项目才添加 ' + projectField + ' 属性。不要从材料推断项目。',
    '项目支持纯文本或双链列表。跨项目只建一份卡片，例如 ' + projectField + ': ["[[项目 A]]", "[[项目 B]]"]。双链必须加引号。',
    '可用 categories 和 tags 列表记录分类和标签。仅在来源已知时，在答案末尾附上真实的来源双链或网址。',
    ...(layered ? ['提示只给回忆线索。要点用 2–5 条无序列表，每条写一个能独立核对的判断。'] : []),
  ].join('\n');

  const card = [
    '---',
    'sr_id: "<为这张卡新生成的 UUID>"',
    'sr_status: draft',
    ...(project ? [projectField + ':', '  - ' + JSON.stringify(project)] : []),
    ...(example ? ['tags:', '  - 学习方法'] : []),
    '---', '',
    '## ' + headings.question[0],
    example ? '同一段文字读了三遍都觉得熟悉。怎样检查自己能否独立解释它？' : '<可独立作答的问题>',
    '', '---', '',
    ...(layered ? [
      '## ' + headings.hint[0],
      example ? '想想阅读时有哪些线索在帮助你。' : '<不泄露答案的线索>',
      '', '## ' + headings.keyPoints[0],
      example ? '- 合上书，用自己的话复述核心观点。' : '- <自查要点一>',
      example ? '- 对照原文，找出遗漏或误解。' : '- <自查要点二>',
      '',
    ] : []),
    '## ' + headings.answer[0],
    example ? '先合上书复述，再打开书核对。重读时，熟悉的措辞会提供线索。移除这些线索后，才能看出哪些观点还需要回顾。'
      : '<结论和理由>',
  ].join('\n');

  return [
    ...(example ? [instructions] : []),
    format,
    example ? '## 示例（仅供参考，请替换题目、答案和标签）' : '## 文件模板',
    '~~~markdown\n' + card + '\n~~~',
    ...(example ? [delivery] : []),
  ].join('\n\n');
}

export async function copyAiCardSpecToClipboard(settings: SpecSettings, mode: CardSpecMode): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(buildCardSpec(settings, mode));
    return true;
  } catch {
    return false;
  }
}
