import logo from '../Assets/logo.png'
import grass from '../Assets/grass_block.png'
import command from '../Assets/command_block.png'
import cobblestone from '../Assets/cobblestone.png'
import gold from '../Assets/gold_block.png'

/* 悦灵（Allay）素材：形象版权归 Mojang Studios，仅作非商业品牌标识使用 */
/* 统一使用同一张动图，避免界面里 gif 与 webp 混用 */
import allayAnim from '../Assets/allay/allay-fly.gif'

export const IMG = { logo, grass, command, cobblestone, gold }

/** 悦灵形象：界面中一律使用这张动图 */
export const ALLAY = {
  anim: allayAnim
}

export default IMG
