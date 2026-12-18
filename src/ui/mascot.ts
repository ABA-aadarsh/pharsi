import type { ImageSourcePropType } from 'react-native';
import wave from '../../assets/mascot/mascot_wave.png';
import listen from '../../assets/mascot/mascot_listen.png';
import saved from '../../assets/mascot/mascot_saved.png';
import thinking from '../../assets/mascot/mascot_thinking.png';
import backup from '../../assets/mascot/mascot_backup.png';
import peek from '../../assets/mascot/mascot_peek.png';
import oops from '../../assets/mascot/mascot_oops.png';

export type MascotPose = 'wave' | 'listen' | 'saved' | 'thinking' | 'backup' | 'peek' | 'oops';

/** Owner-supplied final mascot PNGs (mascot assets spec §2). */
export const MASCOT_SOURCES: Readonly<Record<MascotPose, ImageSourcePropType>> = {
  wave,
  listen,
  saved,
  thinking,
  backup,
  peek,
  oops,
};
