/**
 * 内置皮肤（启动器专属）
 *
 * 素材随安装包一起打包在 `Assets/skins/` 下，首次启动时会释放到
 * `{exe目录}/Allay-Launcher/skins/library/`，用户在「我的皮肤」里可直接套用。
 * 释放规则与内置主题一致：目标文件已存在则跳过，用户删除后下次启动会重新补齐。
 *
 * 字段说明：
 *   file   打包在 Assets/skins/ 下的素材文件名
 *   name   释放到皮肤库后的显示名（同时作为文件名）
 *   model  皮肤模型：classic（史蒂夫 4px 手臂）/ slim（爱丽克丝 3px 手臂）
 */
export const BUILTIN_SKINS = [
  { file: 'allay.png', name: '悦灵', model: 'classic' },
  { file: 'allay-girl.png', name: '悦灵娘', model: 'classic' }
]

export default BUILTIN_SKINS
