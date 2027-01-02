import { useState, useEffect, useLayoutEffect, useMemo, useRef, Fragment, type CSSProperties } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Share2, Sparkles, Shuffle, CircleHelp } from 'lucide-react';

// Функции для правильной работы с Unicode в base64
const encodeBase64 = (str: string): string => {
  const bytes: Uint8Array = new TextEncoder().encode(str);
  const bin: string = String.fromCharCode(...bytes);
  return btoa(bin)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
};

const decodeBase64 = (str: string): string => {
  // URLSearchParams превращает «+» из обычного base64 в пробел: возвращаем обратно
  let base64: string = str
      .replace(/ /g, '+')
      .replace(/-/g, '+')
      .replace(/_/g, '/');

  // паддинг: длина должна делиться на 4
  const pad = base64.length % 4;
  if (pad) {
    base64 += '='.repeat(4 - pad);
  }

  const bin: string = atob(base64);
  const bytes: Uint8Array = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
};

interface Question {
  id: number;
  text: string;
  type: 'single' | 'multiple';
  maxAnswers?: number;
}

interface Answers {
  [key: number]: string[];
  custom?: Array<{ question: string; answer: string[] }>;
}

// Эмодзи, номер слота на странице и код позиции внутри слота (1–9, сетка 3×3 слева направо и сверху вниз).
// В data лежат одной строкой вида "🕹️6/5,🌟12/1,..." (эмодзи, слот, позиция через запятую)
interface Decoration {
  emoji: string;
  slot: number;
  pos: number;
}

interface AppData {
  id?: string;
  year?: number;
  v?: string;
  userName?: string;
  questions: Question[];
  answers: Answers;
  custom: Array<{ question: string; answer: string[] }>;
  decorations?: string;
  starSeed?: number;
  // свои номинации осознанно пропущены: при открытии сразу показываем результаты
  noCustom?: boolean;
}

const QUESTIONS: Question[] = [
  { id: 1, text: 'Саундтрек года', type: 'multiple', maxAnswers: 3 },
  { id: 2, text: 'Топ фильмов/сериалов года', type: 'multiple', maxAnswers: 3 },
  { id: 3, text: 'Победа года', type: 'single' },
  { id: 4, text: 'Разочарование года', type: 'single' },
  { id: 5, text: 'Занятия года', type: 'multiple', maxAnswers: 3 },
  { id: 6, text: 'Игра/развлечение года', type: 'single' },
  { id: 7, text: 'Поездка или встреча года', type: 'single' },
  { id: 8, text: 'Самая дурацкая покупка года', type: 'single' },
  { id: 9, text: 'Неожиданное событие года', type: 'single' },
  { id: 10, text: 'Открытие года', type: 'single', maxAnswers: 3 },
  { id: 11, text: 'Что не успелось в 2026-м', type: 'single' },
  { id: 12, text: 'Топ желаний в 2027', type: 'multiple' },
];

const PREVIOUS_YEAR_STORAGE_KEY = 'yearReview2025';
const PREVIOUS_YEAR_PATH = '/2025/';

// Опрос пройден, если у каждого вопроса есть ответ (пропуск хранится как «-»)
const isSurveyCompleted = (data: AppData): boolean => {
  const questions = data.questions?.length ? data.questions : QUESTIONS;
  return questions.every(question => (data.answers?.[question.id] ?? []).length > 0);
};

// Ссылка без ?data: 2025 сам читает свой LS (тот же origin). Без законченного опроса баннера нет
const getPreviousYearUrl = (): string | null => {
  try {
    const saved = localStorage.getItem(PREVIOUS_YEAR_STORAGE_KEY);
    if (saved === null || !isSurveyCompleted(JSON.parse(decodeBase64(saved)))) return null;
    return PREVIOUS_YEAR_PATH;
  } catch {
    return null;
  }
};

// Имя из итогов 2025 подставляем в приветствие, если своего имени в 2026 ещё нет
const getPreviousYearName = (): string => {
  try {
    const saved = localStorage.getItem(PREVIOUS_YEAR_STORAGE_KEY);
    if (saved === null) return '';
    const name = (JSON.parse(decodeBase64(saved)) as AppData).userName;
    return typeof name === 'string' ? name.trim() : '';
  } catch {
    return '';
  }
};

// Включение и выключение «лампового экрана»: точка вспыхивает, потом разворачивается линия, потом экран
const BANNER_SPARK_VARIANTS = {
  off: { opacity: 0, scale: 0.5 },
  on: {
    opacity: [0, 1, 0.2, 1, 0.3, 1, 0],
    scale: [0.5, 1, 0.8, 1.1, 0.9, 1.2, 0.2],
    transition: { duration: 0.8, ease: 'linear' as const },
  },
  exit: { opacity: 0, transition: { duration: 0.1 } },
};

// Ступенчатая анимация «попиксельно»: значение меняется рывками, а не плавно
const BANNER_STEPS = 8;
const bannerStepped = (t: number): number => Math.floor(t * BANNER_STEPS) / BANNER_STEPS;

// Слот под баннер раздвигает контент: высота слота и распорка под ним растут синхронно с разверткой
const BANNER_GAP = 32;

const BANNER_SLOT_VARIANTS = {
  off: { height: 0 },
  on: { height: 'auto', transition: { duration: 0.5, delay: 0.8, ease: bannerStepped } },
  exit: { height: 0, transition: { duration: 0.4, ease: bannerStepped } },
};

const BANNER_GAP_VARIANTS = {
  off: { height: 0 },
  on: { height: BANNER_GAP, transition: { duration: 0.5, delay: 0.8, ease: bannerStepped } },
  exit: { height: 0, transition: { duration: 0.4, ease: bannerStepped } },
};

// Развертка через clip-path, а не scale: текст внутри не сплющивается
const BANNER_CRT_VARIANTS = {
  off: { clipPath: 'inset(50% 50% 50% 50%)', filter: 'brightness(1)' },
  on: {
    clipPath: ['inset(50% 50% 50% 50%)', 'inset(48% 0% 48% 0%)', 'inset(0% 0% 0% 0%)'],
    filter: ['brightness(4)', 'brightness(3)', 'brightness(1)'],
    transition: { duration: 0.5, delay: 0.8, times: [0, 0.5, 1], ease: bannerStepped },
  },
  exit: {
    clipPath: ['inset(0% 0% 0% 0%)', 'inset(48% 0% 48% 0%)', 'inset(50% 50% 50% 50%)'],
    filter: ['brightness(1)', 'brightness(3)', 'brightness(4)'],
    transition: { duration: 0.4, times: [0, 0.6, 1], ease: bannerStepped },
  },
};

// Направление берём через custom, чтобы уходящий экран тоже получил актуальное значение
const SLIDE_VARIANTS = {
  enter: (direction: number) => ({ opacity: 0, x: direction * 100 }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: direction * -100 }),
};

const randomBetween = (min: number, max: number) => min + Math.random() * (max - min);

type MotionKind = 'sway' | 'levitate' | 'zoom';

// Явная амплитуда и длительность одного цикла для каждой анимации
const MOTION_BASE = {
  sway: { amplitude: 12, duration: 6 }, // градусы, как стрелка метронома
  levitate: { amplitude: 18, duration: 6 }, // пиксели, плавное парение
  zoom: { amplitude: 0.12, duration: 6 }, // доля от исходного размера
};

// Основная анимация выражена явно, вторая и третья спокойнее и медленнее
const MOTION_RANKS = [
  { amplitude: 1, duration: 1 },
  { amplitude: 0.4, duration: 2.5 },
  { amplitude: 0.2, duration: 4 },
];

const MOTION_ORDERS: MotionKind[][] = [
  ['sway', 'levitate', 'zoom'],
  ['sway', 'zoom', 'levitate'],
  ['levitate', 'sway', 'zoom'],
  ['levitate', 'zoom', 'sway'],
  ['zoom', 'sway', 'levitate'],
  ['zoom', 'levitate', 'sway'],
];

const shuffle = <T,>(items: T[]): T[] => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

const SINE_EASING = 'cubic-bezier(0.37, 0, 0.63, 1)';
const MAX_TILT = 10;

// Каждое движение — отдельная CSS-анимация по своему свойству (rotate, translate, scale), синусоидальная и с обратным ходом.
// Параметры передаём через CSS-переменные, фазу размазываем отрицательной задержкой, чтобы значки не двигались синхронно
const cssAnimation = (name: string, halfCycle: number, easing = SINE_EASING) =>
  `${name} ${halfCycle}s ${easing} ${-randomBetween(0, halfCycle * 2)}s infinite alternate`;

const buildDecorationMotion = (order: MotionKind[]): CSSProperties => {
  const vars: Record<string, string | number> = {};
  const animations: string[] = [];
  const swayRank = order.indexOf('sway');
  // Там, где покачивание еле заметно, значок просто слегка наклонён
  vars['--tilt'] = `${swayRank === 0 ? 0 : randomBetween(-MAX_TILT, MAX_TILT)}deg`;
  order.forEach((kind, rank) => {
    const base = MOTION_BASE[kind];
    const amplitude = base.amplitude * MOTION_RANKS[rank].amplitude;
    const cycle = base.duration * MOTION_RANKS[rank].duration * randomBetween(0.9, 1.15);
    if (kind === 'sway') {
      vars['--sway'] = `${amplitude}deg`;
      animations.push(cssAnimation('deco-sway', cycle / 2));
    } else if (kind === 'levitate') {
      vars['--levitate'] = `${amplitude}px`;
      animations.push(cssAnimation('deco-levitate', cycle / 2));
    } else {
      vars['--zoom'] = amplitude;
      animations.push(cssAnimation('deco-zoom', cycle / 2));
    }
  });
  return { ...vars, animation: animations.join(', ') } as CSSProperties;
};

// Вращающиеся эмодзи: вращение выражено явно, левитация и zoom почти незаметны
const SPINNING_EMOJI = new Set(['⭐', '🌟', '❄️', '🪩', '🍊', '🍎', '🍪', '🎲', '🍬', '🧭', '🏀', '⚽', '🌕', '🍕', '🎱', '🛟', '🪃']);

const buildSpinningMotion = (): CSSProperties =>
  ({
    '--levitate': '7px',
    '--zoom': 0.03,
    animation: [
      `deco-spin 30s linear ${-randomBetween(0, 30)}s infinite`,
      cssAnimation('deco-levitate', 7.5),
      cssAnimation('deco-zoom', 11),
    ].join(', '),
  }) as CSSProperties;

// Остальным достаётся своя комбинация порядка анимаций, пока комбинаций хватает
const createDecorationMotions = (decorations: Decoration[]) => {
  const orders = shuffle(MOTION_ORDERS);
  let next = 0;
  return decorations.map(({ emoji }) =>
    SPINNING_EMOJI.has(emoji) ? buildSpinningMotion() : buildDecorationMotion(orders[next++ % orders.length]),
  );
};

// Генератор псевдослучайных чисел с зерном: звёзды и размеры значков однозначно определяются набором значков
const createRandom = (seed: string) => {
  let hash = 1779033703;
  for (let i = 0; i < seed.length; i++) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }
  let state = hash >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// Размер значка — доля от базового, одна из пяти градаций; выбирается по зерну, чтобы не прыгал при обновлении страницы
const ICON_SCALES = [0.8, 0.85, 0.9, 0.95, 1];

// Размер зависит только от самого значка (эмодзи, слот и подслот), поэтому замена одного значка не меняет остальные
const createScale = ({ emoji, slot, pos }: Decoration): number =>
  ICON_SCALES[Math.floor(createRandom(`scale:${emoji}${slot}/${pos}`)() * ICON_SCALES.length)];

// Слоты: углы (0–3), по три слева (4–6) и справа (7–9) сверху вниз, по три сверху (10–12) и снизу (13–15) слева направо.
// Геометрия считается в computeDecorationLayout по размеру окна
type SlotSide = 'left' | 'right' | 'top' | 'bottom';
const SLOT_SIDES: SlotSide[] = ['left', 'right', 'top', 'bottom'];
const SLOT_COUNT = 16;

const CORNER_SLOTS = [0, 1, 2, 3];
const SIDE_SLOTS = [[4, 5, 6], [7, 8, 9]];
const EDGE_SLOTS = [[10, 11, 12], [13, 14, 15]];
const DECORATION_COUNT = 10;

// В коротких рядах (левый и правый на горизонтальном экране) по одному значку, в длинных (верхний и нижний) по два
const SHORT_ROW_ICONS = 1;
const LONG_ROW_ICONS = 2;

const pickSlots = (): number[] => [
  ...CORNER_SLOTS,
  ...SIDE_SLOTS.flatMap(side => shuffle(side).slice(0, SHORT_ROW_ICONS)),
  ...EDGE_SLOTS.flatMap(edge => shuffle(edge).slice(0, LONG_ROW_ICONS)),
];

// Код позиции внутри слота (1–9, сетка 3×3, как в крестиках-ноликах): значок в центре подслота, но целиком внутри слота
const CENTER_POS = 5;
const isCornerSlot = (slot: number) => slot < CORNER_SLOTS.length;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Viewport {
  width: number;
  height: number;
}

interface DecorationLayout {
  iconSize: number;
  // Все слоты — прямоугольники в координатах окна; углы по порядку: левый верхний, правый верхний, левый нижний, правый нижний
  corners: Rect[];
  slots: Record<SlotSide, Rect[]>;
}

// Центр экрана фиксированного размера свободен для контента
const CENTER_AREA = { width: 880, height: 440 };

// Угловые слоты одинакового размера на одинаковом расстоянии от краёв окна
const cornerRects = ({ width, height }: Viewport, edge: number, size: number): Rect[] => {
  const right = width - edge - size;
  const bottom = height - edge - size;
  return [
    { left: edge, top: edge, width: size, height: size },
    { left: right, top: edge, width: size, height: size },
    { left: edge, top: bottom, width: size, height: size },
    { left: right, top: bottom, width: size, height: size },
  ];
};

// Три слота в ряд внутри прямоугольника
const splitRow = (left: number, top: number, width: number, height: number): Rect[] =>
  [0, 1, 2].map(i => ({ left: left + (i * width) / 3, top, width: width / 3, height }));

// Три слота в столбик внутри прямоугольника
const splitColumn = (left: number, top: number, width: number, height: number): Rect[] =>
  [0, 1, 2].map(i => ({ left, top: top + (i * height) / 3, width, height: height / 3 }));

const computeDecorationLayout = (viewport: Viewport): DecorationLayout => {
  const { width, height } = viewport;
  const iconSize = width < 640 ? 48 : 72;
  const isPortrait = height > width && width < 900;

  if (isPortrait) {
    // Размеры подобраны для значка 48 px и масштабируются под размер значка.
    // Сверху вниз: узкий ряд (слоты «слева»), широкий ряд («сверху»), свободный центр, широкий ряд («снизу»), узкий ряд («справа»)
    const k = iconSize / 48;
    const margin = 35 * k;
    const thin = 62 * k;
    const wide = 110 * k;
    const wideGap = 16 * k + wide / 3;
    const cornerWidth = 115 * k;
    const sideMargin = 12 * k;
    const cornerOffset = 12 * k;
    const cornerSize = 72 * k;
    return {
      iconSize,
      corners: cornerRects(viewport, cornerOffset, cornerSize),
      slots: {
        left: splitRow(cornerWidth, margin, width - 2 * cornerWidth, thin),
        top: splitRow(sideMargin, margin + thin + wideGap, width - 2 * sideMargin, wide),
        bottom: splitRow(sideMargin, height - margin - thin - wideGap - wide, width - 2 * sideMargin, wide),
        right: splitRow(cornerWidth, height - margin - thin, width - 2 * cornerWidth, thin),
      },
    };
  }

  // Центр фиксированного размера свободен для контента; слоты занимают всё между ним и краями окна
  const marginX = 96;
  const marginY = 64;
  const cornerWidth = 245;
  const thicknessX = Math.max((width - CENTER_AREA.width) / 2 - marginX, 0);
  const thicknessY = Math.max((height - CENTER_AREA.height) / 2 - marginY, 0);
  // Верхний и нижний ряды целиком сдвинуты от центра к краю
  const rowShift = 25;
  const rowTop = marginY - rowShift;
  const columnTop = marginY + thicknessY;
  const columnHeight = height - 2 * columnTop;
  return {
    iconSize,
    corners: cornerRects(viewport, 48, iconSize + 48),
    slots: {
      left: splitColumn(marginX, columnTop, thicknessX, columnHeight),
      right: splitColumn(width - marginX - thicknessX, columnTop, thicknessX, columnHeight),
      top: splitRow(cornerWidth, rowTop, width - 2 * cornerWidth, thicknessY),
      bottom: splitRow(cornerWidth, height - rowTop - thicknessY, width - 2 * cornerWidth, thicknessY),
    },
  };
};

// ?debugSlots — жёлтый пунктир по границам слотов
const DEBUG_SLOTS = new URLSearchParams(window.location.search).has('debugSlots');

const useViewport = (): Viewport => {
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => {
    const update = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return viewport;
};

// Центр значка в центре подслота, но не ближе половины размера значка к краю слота
const placeCenter = (start: number, length: number, cell: number, size: number) => {
  const allowedLow = start + size / 2;
  const allowedHigh = start + length - size / 2;
  if (allowedLow > allowedHigh) return start + length / 2;
  return Math.min(Math.max(start + ((cell + 0.5) * length) / 3, allowedLow), allowedHigh);
};

// Стиль значка: подслот по коду 1–9, слот вне экрана или меньше значка скрываем
const getDecorationStyle = (layout: DecorationLayout, slot: number, pos: number, scale: number): CSSProperties => {
  const size = layout.iconSize * scale;
  const rect = isCornerSlot(slot)
    ? layout.corners[slot]
    : layout.slots[SLOT_SIDES[Math.floor((slot - CORNER_SLOTS.length) / 3)]][(slot - CORNER_SLOTS.length) % 3];
  if (rect.width < size || rect.height < size) return { display: 'none' };
  return {
    left: placeCenter(rect.left, rect.width, (pos - 1) % 3, size) - size / 2,
    top: placeCenter(rect.top, rect.height, Math.floor((pos - 1) / 3), size) - size / 2,
    width: size,
    height: size,
  };
};

const DECORATION_POOL = [
  // были в 2026
  '✨', '👾', '🥂', '🎁', '🦾', '🎄', '❄️',
  // были в 2025
  '🎮', '⭐',
  // новые
  '🔮', '🛸', '🕹️', '🪄', '🔭', '🪩', '⛄', '🔔', '🕯️', '🍊', '🚀', '🍎', '🤖',
  // ещё звёзды
  '🌟',
  // ещё новые
  '🎈', '🎉', '🧸', '🍾', '🧁', '🍪', '🍬', '🧦',
  '🧣', '🎩', '🪁', '🎲', '🎯', '🎸', '📻', '💾',
  '📼', '🔋', '🪐', '🌙', '🌠', '🛰️', '🦄',
  '📷', '🎬', '🧭', '💡', '🧪', '🏀', '⚽', '🎳', '🍩', '🍭',
  '🍓', '🍒', '🌕', '☕', '🍕', '🧀', '🐳', '🌵', '🍁',
  '🍄', '🍫', '🍷', '🍹', '🎧', '🕶️', '💎', '🎨', '🏆',
  '🎱', '🔑', '🔥', '⚡',
  '📡', '⌚', '🎀', '🧨', '🗿',
  '💰', '🎙️', '🛎️', '🎒', '☂️', '🛵', '✈️', '⛺',
  '🏔️', '📚', '💌', '📅', '🃏', '🎴',
  '🪃', '⛩️', '🏖️', '🪵', '🛟', '🛠️', '📬', '🥦', '⛳️', '🚜', '🪎', '💈', '🛍️', '💬',
];

// Набор для старых ссылок без сохранённых значков
const DEFAULT_SLOTS = [0, 1, 2, 3, 5, 8, 10, 12, 13, 15];
const DEFAULT_DECORATIONS: Decoration[] = ['✨', '🎁', '❄️', '🎄', '👾', '🥂', '🦾', '🚀', '🔮', '🛸'].map((emoji, index) => ({
  emoji,
  slot: DEFAULT_SLOTS[index],
  pos: CENTER_POS,
}));

// Подслоты каждой стороны нумеруются вдоль неё (9 штук: ряды у боковых колонок, столбцы у верхней и нижней),
// между значками одной стороны минимум два пустых ряда подслотов
const MIN_ROW_GAP = 3;
const hasSpacedRows = (decorations: Decoration[]) =>
  [...SIDE_SLOTS, ...EDGE_SLOTS].every(group => {
    const isColumn = EDGE_SLOTS.includes(group);
    const lines = decorations
      .filter(({ slot }) => group.includes(slot))
      .map(({ slot, pos }) => group.indexOf(slot) * 3 + (isColumn ? (pos - 1) % 3 : Math.floor((pos - 1) / 3)))
      .sort((a, b) => a - b);
    return lines.every((line, index) => index === 0 || line - lines[index - 1] >= MIN_ROW_GAP);
  });

// Эмодзи в наборе не повторяются; exclude — значки, которые уже на экране
const createDecorations = (exclude: string[] = []): Decoration[] => {
  for (;;) {
    const emoji = shuffle(DECORATION_POOL.filter(item => !exclude.includes(item)));
    const decorations = pickSlots().map((slot, index) => ({
      emoji: emoji[index],
      slot,
      pos: Math.floor(randomBetween(1, 10)),
    }));
    if (hasSpacedRows(decorations)) return decorations;
  }
};

const serializeDecorations = (decorations: Decoration[]): string =>
  decorations.map(({ emoji, slot, pos }) => `${emoji}${slot}/${pos}`).join(',');

const parseDecorations = (value: unknown): Decoration[] | null => {
  const items = typeof value === 'string' ? value.split(',') : [];
  if (items.length !== DECORATION_COUNT) return null;
  const decorations: Decoration[] = [];
  const usedSlots = new Set<number>();
  const usedEmoji = new Set<string>();
  for (const item of items) {
    const match = item.match(/^(\D+)(\d{1,2})\/([1-9])$/);
    if (!match) return null;
    const [, emoji, slotText, posText] = match;
    const slot = Number(slotText);
    if (!DECORATION_POOL.includes(emoji) || slot >= SLOT_COUNT || usedSlots.has(slot) || usedEmoji.has(emoji)) return null;
    usedSlots.add(slot);
    usedEmoji.add(emoji);
    decorations.push({ emoji, slot, pos: Number(posText) });
  }
  return decorations;
};

const STORAGE_KEY = 'yearReview2026';
// Секретный параметр: вместе с ?data на экране результатов даёт кнопку «Сохранить себе» для переноса данных в другой браузер
const TRANSFER_PARAM = 'transfer';
const FORMAT_YEAR = 2026;
// Версия формата data по semver: принимаем данные с той же мажорной версией
const FORMAT_VERSION = '2.0.0';

// Данные принимаются только этого года и этого мажорного формата, иначе считаем их отсутствующими
const parseAppData = (raw: string | null): AppData | null => {
  if (!raw) return null;
  try {
    const data = JSON.parse(decodeBase64(raw)) as AppData;
    const major = typeof data.v === 'string' ? data.v.split('.')[0] : null;
    if (data.year !== FORMAT_YEAR || major !== FORMAT_VERSION.split('.')[0]) return null;
    return data;
  } catch {
    return null;
  }
};

const readSharedData = (): AppData | null => parseAppData(new URLSearchParams(window.location.search).get('data'));
const hasUnknownSharedData = (): boolean =>
  new URLSearchParams(window.location.search).has('data') && !readSharedData();
const readStoredData = (): AppData | null => parseAppData(localStorage.getItem(STORAGE_KEY));

// Идентификатор формы создаётся один раз и живёт, пока жив LS; он короткий, чтобы не раздувать ссылку
const createFormId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, byte => byte.toString(36).padStart(2, '0')).join('').slice(0, 8);
};

// Ответ считается заполненным, если в нём есть непустая строка кроме пропуска «-»
const filledAnswers = (answer: string[] | undefined): string[] =>
  (answer ?? []).map(line => (line ?? '').trim()).filter(line => line && line !== '-');

// Номера вопросов, где локально что-то заполнено и это отличается от ссылки (локально пустые не считаются)
const findConflicts = (local: AppData, shared: AppData): string[] => {
  const conflicts: string[] = [];
  for (const question of QUESTIONS) {
    const own = filledAnswers(local.answers?.[question.id]);
    if (own.length && own.join('\n') !== filledAnswers(shared.answers?.[question.id]).join('\n')) {
      conflicts.push(String(question.id));
    }
  }
  if ((local.custom?.length ?? 0) > 0 && JSON.stringify(local.custom) !== JSON.stringify(shared.custom ?? [])) {
    conflicts.push('свои номинации');
  }
  if (local.userName?.trim() && local.userName.trim() !== (shared.userName ?? '').trim()) conflicts.push('имя');
  if (local.decorations && shared.decorations && local.decorations !== shared.decorations) conflicts.push('значки');
  return conflicts;
};

// Читаем значки синхронно, чтобы набор не мигал после загрузки: из ссылки, иначе из LS, иначе новый случайный
const loadDecorations = (): Decoration[] => {
  try {
    const shared = readSharedData();
    const saved = parseDecorations((shared ?? readStoredData())?.decorations);
    if (saved) return saved;
    if (shared) return DEFAULT_DECORATIONS;
  } catch {
    // Битые данные: считаем набор не выбранным
  }
  // Форму ещё не заполняли: значков нет, пока пользователь сам не нажмёт кнопку генерации.
  // Если ответы уже есть, а набора нет (старые сохранения), выбираем случайный
  const stored = readStoredData();
  const hasAnswers = Object.values(stored?.answers ?? {}).some(answer => filledAnswers(answer).length > 0);
  return hasAnswers ? createDecorations() : [];
};

// Номер неба растёт при каждом нажатии кнопки ✨ и хранится в данных: от него зависят звёзды
const loadStarSeed = (): number => {
  const value = (readSharedData() ?? readStoredData())?.starSeed;
  return Number.isInteger(value) && value! >= 0 ? value! : 0;
};

interface Star {
  left: number;
  top: number;
  size: number;
  min: number;
  max: number;
  duration: number;
  delay: number;
}

const STAR_COUNT = 70;

// Размеры в пикселях: мелких много, крупных несколько
const createStars = (seed: number): Star[] => {
  const random = createRandom(`stars:${seed}`);
  const between = (min: number, max: number) => min + random() * (max - min);
  return Array.from({ length: STAR_COUNT }, () => {
    const roll = random();
    const size = roll < 0.65 ? 2 : roll < 0.92 ? 3 : 4;
    const max = between(0.3, 0.55) + (size - 2) * 0.08;
    const duration = between(12, 28);
    return {
      left: random() * 100,
      top: random() * 100,
      size,
      min: between(0.05, 0.12),
      max,
      duration,
      delay: -random() * duration,
    };
  });
};

// Едва заметное небо за контентом: звёзды медленно разгораются и гаснут
const StarField = ({ seed, visible, fadeMs }: { seed: number; visible: boolean; fadeMs: number }) => {
  const stars = useMemo(() => createStars(seed), [seed]);

  return (
    <div
      className="pointer-events-none fixed inset-0"
      style={{ opacity: visible ? 1 : 0, transition: `opacity ${fadeMs}ms ease-in-out` }}
      aria-hidden="true"
    >
      {stars.map((star, index) => (
        <span
          key={index}
          className="pixel-star"
          style={
            {
              left: `${star.left}%`,
              top: `${star.top}%`,
              width: star.size,
              height: star.size,
              '--star-min': star.min,
              '--star-max': star.max,
              animationDuration: `${star.duration}s`,
              animationDelay: `${star.delay}s`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
};

const createMotion = (emoji: string) =>
  SPINNING_EMOJI.has(emoji) ? buildSpinningMotion() : buildDecorationMotion(shuffle(MOTION_ORDERS)[0]);

// Значки меняются внахлёст: старты замен растянуты на SWAP_TOTAL_MS, каждая гаснет и зажигается за 2 × FADE_MS
const DECORATION_FADE_MS = 250;
const DECORATION_SWAP_TOTAL_MS = 400;
const DECORATION_STAR_MIN_MS = 600;

// Значки лежат в фиксированном слое окна, при прокрутке не двигаются.
// При смене набора слоты по одному в случайном порядке гаснут, меняют значок и загораются
const sameDecoration = (a: Decoration, b: Decoration) => a.emoji === b.emoji && a.slot === b.slot && a.pos === b.pos;

const AnimatedDecorations = ({
  decorations,
  starSeed,
  onReplace,
  revealed = true,
}: {
  decorations: Decoration[];
  starSeed: number;
  onReplace?: (index: number, exclude: string[]) => void;
  // false — значки и звёзды ещё скрыты (страница грузится), при true появляются так же, как при смене набора
  revealed?: boolean;
}) => {
  const [shown, setShown] = useState(decorations);
  const [motions, setMotions] = useState(() => createDecorationMotions(decorations));
  const [scales, setScales] = useState(() => decorations.map(createScale));
  const [shownStarSeed, setShownStarSeed] = useState(starSeed);
  const [starsVisible, setStarsVisible] = useState(revealed);
  const [starFadeMs, setStarFadeMs] = useState(DECORATION_STAR_MIN_MS / 2);
  const [fading, setFading] = useState<Set<number>>(() => new Set(revealed ? [] : decorations.map((_, index) => index)));
  const introPending = useRef(!revealed);
  const initialDecorations = useRef(decorations);
  const starSeedRef = useRef(starSeed);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const layout = computeDecorationLayout(useViewport());

  // Первое появление при загрузке страницы: значки зажигаются по одному в случайном порядке, звёзды разгораются вместе с ними
  useEffect(() => {
    if (!revealed || !introPending.current) return;
    introPending.current = false;
    const step = DECORATION_SWAP_TOTAL_MS / decorations.length;
    const timers = shuffle(decorations.map((_, index) => index)).map((slot, order) =>
      window.setTimeout(
        () =>
          setFading(prev => {
            const next = new Set(prev);
            next.delete(slot);
            return next;
          }),
        order * step,
      ),
    );
    setStarFadeMs(DECORATION_SWAP_TOTAL_MS + DECORATION_FADE_MS);
    setStarsVisible(true);
    return () => timers.forEach(window.clearTimeout);
  }, [revealed]);

  useEffect(() => {
    if (decorations === initialDecorations.current) return;
    initialDecorations.current = decorations;
    setFading(new Set());
    // Значков ещё не было (первая генерация): все появляются по одному, звёзды не трогаем
    if (shownRef.current.length === 0) {
      if (!decorations.length) return;
      const appearStep = DECORATION_SWAP_TOTAL_MS / decorations.length;
      setShown(decorations);
      setMotions(createDecorationMotions(decorations));
      setScales(decorations.map(createScale));
      setFading(new Set(decorations.map((_, index) => index)));
      const appearTimers = shuffle(decorations.map((_, index) => index)).map((slot, order) =>
        window.setTimeout(
          () =>
            setFading(prev => {
              const next = new Set(prev);
              next.delete(slot);
              return next;
            }),
          order * appearStep,
        ),
      );
      return () => appearTimers.forEach(window.clearTimeout);
    }
    // Меняются только те значки, что отличаются от показанных: весь набор по кнопке ✨ или один по клику
    const changed = decorations.map((_, index) => index).filter(index => !sameDecoration(decorations[index], shownRef.current[index]));
    const timers: number[] = [];
    const step = DECORATION_SWAP_TOTAL_MS / decorations.length;
    shuffle(changed).forEach((slot, order) => {
      timers.push(
        window.setTimeout(() => setFading(prev => new Set(prev).add(slot)), order * step),
        window.setTimeout(() => {
          setShown(prev => prev.map((item, index) => (index === slot ? decorations[slot] : item)));
          setMotions(prev => prev.map((item, index) => (index === slot ? createMotion(decorations[slot].emoji) : item)));
          setScales(prev => prev.map((item, index) => (index === slot ? createScale(decorations[slot]) : item)));
          setFading(prev => {
            const next = new Set(prev);
            next.delete(slot);
            return next;
          });
        }, order * step + DECORATION_FADE_MS),
      );
    });
    // Звёзды меняются только вместе с номером неба (кнопка ✨): гаснут за первую половину смены,
    // в середине переставляются и зажигаются к последней замене
    if (starSeedRef.current !== starSeed) {
      starSeedRef.current = starSeed;
      const fadeMs = Math.max((changed.length - 1) * step + 2 * DECORATION_FADE_MS, DECORATION_STAR_MIN_MS) / 2;
      setStarFadeMs(fadeMs);
      setStarsVisible(false);
      timers.push(
        window.setTimeout(() => {
          setShownStarSeed(starSeed);
          setStarsVisible(true);
        }, fadeMs),
      );
    }
    return () => timers.forEach(window.clearTimeout);
  }, [decorations]);

  // Страховка: два одинаковых значка на экране одновременно не показываем, лишний скрыт
  const hidden = new Set(shown.flatMap(({ emoji }, index) => (shown.findIndex(item => item.emoji === emoji) < index ? [index] : [])));
  const onScreen = [...shown.map(item => item.emoji), ...decorations.map(item => item.emoji)];

  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
      <StarField seed={shownStarSeed} visible={starsVisible} fadeMs={starFadeMs} />
      {DEBUG_SLOTS &&
        [...layout.corners, ...Object.values(layout.slots).flat()].map((box, index) => (
          <Fragment key={`debug-${index}`}>
            <div className="absolute" style={{ ...box, border: '1px dashed #fcd34d' }} />
            {[1, 2].map(line => (
              <Fragment key={line}>
                <div className="absolute" style={{ left: box.left + (line * box.width) / 3, top: box.top, width: 1, height: box.height, background: 'rgba(255, 255, 255, 0.15)' }} />
                <div className="absolute" style={{ left: box.left, top: box.top + (line * box.height) / 3, width: box.width, height: 1, background: 'rgba(255, 255, 255, 0.15)' }} />
              </Fragment>
            ))}
          </Fragment>
        ))}
      {shown.map(({ emoji, slot, pos }, index) => (
        <div
          key={index}
          className="absolute"
          onClick={() => onReplace && !fading.has(index) && onReplace(index, onScreen)}
          style={{
            ...getDecorationStyle(layout, slot, pos, scales[index]),
            ...(hidden.has(index) ? { display: 'none' } : {}),
            opacity: fading.has(index) ? 0 : 1,
            transition: `opacity ${DECORATION_FADE_MS}ms ease-in-out`,
            pointerEvents: onReplace ? 'auto' : 'none',
            cursor: onReplace ? 'pointer' : 'default',
          }}
        >
          <div style={{ ...motions[index], fontSize: layout.iconSize * scales[index], lineHeight: 1 }} className="text-center opacity-30">
            {emoji}
          </div>
        </div>
      ))}
    </div>
  );
};

const MAX_ANSWER_LINES = 5;

// Список полей ответа: ответ всегда массив, minLines задаёт, сколько полей показано по умолчанию, кнопка добавляет ещё
const AnswerLines = ({
  values,
  minLines,
  onChange,
  onAdd,
  onRemove,
  onEnter,
  borderClass,
  autoFocus,
}: {
  values: string[];
  minLines: number;
  onChange: (index: number, value: string) => void;
  onAdd: (newIndex: number) => void;
  onRemove: (index: number) => void;
  onEnter?: (count: number) => void;
  borderClass: string;
  autoFocus?: boolean;
}) => {
  const count = Math.min(Math.max(minLines, values.length), MAX_ANSWER_LINES);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const pendingFocus = useRef<number | null>(null);

  useEffect(() => {
    if (pendingFocus.current !== null) {
      inputRefs.current[pendingFocus.current]?.focus();
      pendingFocus.current = null;
    }
  }, [count]);

  return (
    <div className="space-y-3">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="relative">
          <input
            ref={element => {
              inputRefs.current[index] = element;
            }}
            type="text"
            value={values[index] && values[index] !== '-' ? values[index] : ''}
            onChange={e => onChange(index, e.target.value)}
            className={`pixel-input w-full bg-[#1a1a3e] text-white border-4 ${borderClass} ${count === 1 ? 'p-6' : 'p-4'} ${index >= minLines ? 'pixel-input--removable' : ''} ${count > 1 ? 'pixel-input--numbered' : ''} focus:border-[#ffd700] outline-none`}
            placeholder={count === 1 ? 'Ваш ответ...' : 'Вариант'}
            autoFocus={autoFocus && index === 0}
            onKeyPress={e => e.key === 'Enter' && onEnter?.(count)}
          />
          {count > 1 && (
            <span className={`pixel-input-number ${values[index] && values[index] !== '-' ? 'pixel-input-number--filled' : ''}`} aria-hidden="true">
              {index + 1}.
            </span>
          )}
          {index >= minLines && (
            <button
              type="button"
              onClick={() => onRemove(index)}
              aria-label="Удалить строку"
              className="absolute right-4 top-1/2 flex -translate-y-1/2 cursor-pointer items-center justify-center border-0 bg-transparent p-1 text-white hover:text-[#ffd700]"
            >
              <svg viewBox="0 0 7 7" className="previous-year-banner__cross" aria-hidden="true">
                <path d="M0 0h1v1H0zM1 1h1v1H1zM2 2h1v1H2zM3 3h1v1H3zM4 4h1v1H4zM5 5h1v1H5zM6 6h1v1H6zM6 0h1v1H6zM5 1h1v1H5zM4 2h1v1H4zM2 4h1v1H2zM1 5h1v1H1zM0 6h1v1H0z" />
              </svg>
            </button>
          )}
        </div>
      ))}
      {count < MAX_ANSWER_LINES && (
        <button
          type="button"
          onClick={() => {
            pendingFocus.current = count;
            onAdd(count);
          }}
          className={`pixel-button bg-[#0a0a1a] hover:bg-[#2a2a5e] text-white/80 px-4 py-3 border-2 ${borderClass} transition-all`}
        >
          Добавить строку
        </button>
      )}
    </div>
  );
};

export default function App() {
  const [currentStep, setCurrentStep] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [customQuestions, setCustomQuestions] = useState<Array<{ question: string; answer: string[] }>>([]);
  const [isCustomStep, setIsCustomStep] = useState(false);
  const customInputCount = customQuestions.length;
  const customTitleRef = useRef<HTMLInputElement>(null);
  const [showUnsavedCustom, setShowUnsavedCustom] = useState(false);
  const [tempCustomQuestion, setTempCustomQuestion] = useState('');
  const [tempCustomAnswers, setTempCustomAnswers] = useState<string[]>(['']);
  const tempCustomAnswer = tempCustomAnswers.filter(a => a.trim()).join(' / ');
  const [showResults, setShowResults] = useState(false);
  const [viewMode, setViewMode] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [showSharePopup, setShowSharePopup] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [direction, setDirection] = useState(1);
  const [isInitialized, setIsInitialized] = useState(false);
  const [isUnknownLink] = useState(hasUnknownSharedData);
  // Страница показывается после загрузки шрифтов; экраны и значки до этого скрыты
  const [isReady, setIsReady] = useState(false);
  const introPending = useRef(true);
  useEffect(() => {
    const loaded = new Promise<void>(resolve => {
      if (document.readyState === 'complete') resolve();
      else window.addEventListener('load', () => resolve(), { once: true });
    });
    const fonts = Promise.all([
      document.fonts.load('1em "Press Start 2P"', 'Яя'),
      document.fonts.load('1em "Press Start 2P"', 'Aa1'),
    ]).catch(() => undefined);
    const timeout = new Promise<void>(resolve => window.setTimeout(resolve, 3000));
    let frame = 0;
    Promise.race([Promise.all([loaded, fonts]), timeout]).then(() => {
      frame = requestAnimationFrame(() => setIsReady(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (isReady) introPending.current = false;
  }, [isReady]);
  const [viewModeQuestions, setViewModeQuestions] = useState<Question[]>(QUESTIONS);
  const [userName, setUserName] = useState<string>('');
  const [decorations, setDecorations] = useState(loadDecorations);
  const [starSeed, setStarSeed] = useState(loadStarSeed);
  const [formId] = useState(() => readStoredData()?.id ?? createFormId());
  const [sharedData, setSharedData] = useState<AppData | null>(null);
  const [canEditShared, setCanEditShared] = useState(false);
  const [hasOwnData, setHasOwnData] = useState(false);
  const [customSkipped, setCustomSkipped] = useState(false);
  const [canImport, setCanImport] = useState(false);
  const [confirmImport, setConfirmImport] = useState(false);
  const [importDone, setImportDone] = useState(false);
  const [replaceConflicts, setReplaceConflicts] = useState<string[] | null>(null);
  const [showWelcome, setShowWelcome] = useState(true);
  const [showAbout, setShowAbout] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [previousYearUrl] = useState(getPreviousYearUrl);
  const [isBannerOpen, setIsBannerOpen] = useState(false);
  const [bannerSparkTop, setBannerSparkTop] = useState(0);
  const welcomeColumnRef = useRef<HTMLDivElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);

  // Точка вспыхивает там, где баннер окажется после раскрытия: контент по центру экрана сдвинется вверх
  useLayoutEffect(() => {
    const column = welcomeColumnRef.current;
    const banner = bannerRef.current;
    const container = column?.parentElement?.parentElement;
    if (!isBannerOpen || !column || !banner || !container) return;

    const containerStyle = getComputedStyle(container);
    const padding = parseFloat(containerStyle.paddingTop) + parseFloat(containerStyle.paddingBottom);
    const columnHeight = column.offsetHeight;
    const newColumnHeight = columnHeight + banner.offsetHeight + BANNER_GAP;
    const containerHeight = Math.max(window.innerHeight, container.offsetHeight);
    const newContainerHeight = Math.max(window.innerHeight, newColumnHeight + padding);

    const oldTop = (containerHeight - columnHeight) / 2;
    const newTop = (newContainerHeight - newColumnHeight) / 2;
    setBannerSparkTop(newTop - oldTop + banner.offsetHeight / 2);
  }, [isBannerOpen]);

  useEffect(() => {
    if (!previousYearUrl) return;
    const timer = window.setTimeout(() => setIsBannerOpen(true), 2000);
    return () => window.clearTimeout(timer);
  }, [previousYearUrl]);

  // Layout-эффект: загруженное состояние попадает в первый показанный кадр, без вспышки приветствия
  useLayoutEffect(() => {
    // Ссылка неизвестного формата: ничего не загружаем и не сохраняем, показываем экран с сообщением
    if (isUnknownLink) return;

    const shared = readSharedData();

    if (shared) {
      setSharedData(shared);
      const stored = readStoredData();
      setCanEditShared(!!shared.id && stored?.id === shared.id);
      setCanImport(new URLSearchParams(window.location.search).has(TRANSFER_PARAM));
      setHasOwnData(!!stored && (Object.keys(stored.answers ?? {}).length > 0 || (stored.custom?.length ?? 0) > 0));
      setAnswers(shared.answers || {});
      setCustomQuestions(shared.custom || []);
      setUserName(shared.userName || '');
      setViewMode(true);
      setShowResults(true);
      setShowWelcome(false);
      setViewModeQuestions(shared.questions ?? QUESTIONS);
      setIsInitialized(true);
      return;
    }

    const stored = readStoredData();
    if (stored) {
      setAnswers(stored.answers || {});
      setCustomQuestions(stored.custom || []);
      setCustomSkipped(!!stored.noCustom);
      setUserName(stored.userName || '');
      setViewModeQuestions(stored.questions ?? QUESTIONS);

      // Пропущенный вопрос ('-') тоже считается отвеченным
      const hasValidAnswers = Object.values(stored.answers || {}).some(answer => (answer ?? []).length > 0);

      // Если есть имя, но нет ответов - показываем приветственный экран
      if ((stored.userName && !hasValidAnswers) || !stored.userName) {
        setShowWelcome(true);
      } else {
        // Найти первый вопрос без ответа и без пропуска
        const firstUnanswered = QUESTIONS.findIndex(q => {
          const ans = stored.answers?.[q.id];
          return !ans || ans.length === 0;
        });
        if (firstUnanswered !== -1) {
          setCurrentStep(firstUnanswered);
          setShowWelcome(false);
        } else if ((!stored.custom || stored.custom.length === 0) && !stored.noCustom) {
          setCurrentStep(QUESTIONS.length - 1);
          setIsCustomStep(true);
          setShowWelcome(false);
        } else {
          setShowResults(true);
          setShowWelcome(false);
        }
      }
    }

    // Ничего ещё не заполнено: подставляем имя из итогов 2025
    const isEmpty =
      !stored || (!stored.userName?.trim() && !Object.values(stored.answers ?? {}).some(a => filledAnswers(a).length > 0) && !stored.custom?.length);
    if (isEmpty) setUserName(getPreviousYearName());
    setIsInitialized(true);
  }, []);

  useEffect(() => {
    // По ссылке ничего не пишем: данные попадают в LS только через «Редактировать»
    if (!viewMode && isInitialized) {
      saveToLocalStorage();
    }
  }, [answers, customQuestions, viewMode, isInitialized, userName, decorations, starSeed, customSkipped]);

  const buildData = (): AppData => ({
    id: formId,
    year: FORMAT_YEAR,
    v: FORMAT_VERSION,
    userName,
    questions: QUESTIONS,
    answers,
    custom: customQuestions,
    decorations: serializeDecorations(decorations),
    starSeed,
    ...(customSkipped ? { noCustom: true } : {}),
  });

  const saveToLocalStorage = () => {
    localStorage.setItem(STORAGE_KEY, encodeBase64(JSON.stringify(buildData())));
  };

  const handleAddAnswerLine = (questionId: number, newIndex: number) => {
    setAnswers(prev => {
      const next = Array.from({ length: newIndex + 1 }, (_, i) => prev[questionId]?.[i] ?? '');
      return { ...prev, [questionId]: next };
    });
  };

  const handleAnswerChange = (questionId: number, value: string, index: number = 0) => {
    setAnswers(prev => {
      const currentAnswers = prev[questionId] || [];
      const newAnswers = Array.from({ length: Math.max(currentAnswers.length, index + 1) }, (_, i) => currentAnswers[i] ?? '');
      newAnswers[index] = value;
      return { ...prev, [questionId]: newAnswers };
    });
  };

  // Клик по значку: он заменяется на другой, которого сейчас нет на экране, и переезжает в любой свободный слот и подслот
  // своей группы (число значков в группах и расстояние между ними сохраняются), углы меняют только подслот
  const replaceDecoration = (index: number, exclude: string[]) => {
    const candidates = DECORATION_POOL.filter(emoji => !exclude.includes(emoji));
    const emoji = candidates[Math.floor(Math.random() * candidates.length)];
    setDecorations(prev => {
      const current = prev[index];
      const others = prev.filter((_, i) => i !== index);
      const group = [CORNER_SLOTS, ...SIDE_SLOTS, ...EDGE_SLOTS].find(slots => slots.includes(current.slot)) ?? [current.slot];
      const options = group
        .filter(slot => !others.some(item => item.slot === slot))
        .flatMap(slot => Array.from({ length: 9 }, (_, i) => ({ emoji, slot, pos: i + 1 })))
        .filter(option => (option.slot !== current.slot || option.pos !== current.pos) && hasSpacedRows([...others, option]));
      const next = options.length ? options[Math.floor(Math.random() * options.length)] : { ...current, emoji };
      return prev.map((item, i) => (i === index ? next : item));
    });
  };

  // Что-то уже заполнено: есть записи шагов (в том числе пропуск) или свои номинации
  const hasProgress = Object.keys(answers).length > 0 || customQuestions.length > 0;

  // Сбрасываем имя, ответы и свои номинации, значки остаются
  const handleReset = () => {
    setUserName('');
    setAnswers({});
    setCustomQuestions([]);
    setCustomSkipped(false);
    setCurrentStep(0);
    setIsCustomStep(false);
    setTempCustomQuestion('');
    setTempCustomAnswers(['']);
    setShowResetConfirm(false);
  };

  const handleNext = () => {
    // Проверяем, есть ли хоть один непустой ответ
    const currentQuestion = !isCustomStep ? QUESTIONS[currentStep] : null;
    if (currentQuestion) {
      const currentAnswers = answers[currentQuestion.id] || [];
      const hasAnyAnswer = currentAnswers.some(a => a && a.trim() !== '' && a !== '-');

      // Если нет ответов, записываем "-"
      if (!hasAnyAnswer) {
        setAnswers(prev => ({ ...prev, [currentQuestion.id]: ['-'] }));
      }
    }

    if (currentStep < QUESTIONS.length - 1) {
      setDirection(1);
      setCurrentStep(prev => prev + 1);
    } else if (!isCustomStep) {
      setDirection(1);
      setIsCustomStep(true);
    } else {
      setShowResults(true);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent, questionId: number) => {
    if (e.key === 'Enter') {
      handleNext();
    }
  };

  // Проверяем, есть ли хоть один непустой ответ для текущего вопроса
  const hasCurrentAnswer = () => {
    if (isCustomStep) return true;
    const currentQuestion = QUESTIONS[currentStep];
    const currentAnswers = answers[currentQuestion.id] || [];
    return currentAnswers.some(a => a && a.trim() !== '' && a !== '-');
  };

  const handlePrev = () => {
    if (isCustomStep) {
      setDirection(-1);
      setIsCustomStep(false);
      setCurrentStep(QUESTIONS.length - 1);
    } else if (currentStep > 0) {
      setDirection(-1);
      setCurrentStep(prev => prev - 1);
    } else {
      setDirection(-1);
      setShowWelcome(true);
    }
  };

  const handleAddCustomQuestion = () => {
    if (tempCustomQuestion.trim() && tempCustomAnswer) {
      const filled = tempCustomAnswers.map(a => a.trim()).filter(Boolean);
      setCustomQuestions(prev => [...prev, { question: tempCustomQuestion, answer: filled }]);
      setCustomSkipped(false);
      setTempCustomQuestion('');
      setTempCustomAnswers(['']);
      customTitleRef.current?.focus();
    }
  };

  const handleRemoveCustomQuestion = (index: number) => {
    setCustomQuestions(prev => prev.filter((_, i) => i !== index));
    setCustomSkipped(false);
  };

  // Несохранённая номинация не должна пропасть молча: сначала просим сохранить или очистить поля
  const handleShowResults = () => {
    if (customInputCount < 3 && (tempCustomQuestion.trim() || tempCustomAnswer.trim())) {
      setShowUnsavedCustom(true);
      return;
    }
    // Результаты без своих номинаций: запоминаем пропуск, чтобы после обновления страницы не возвращать на номинации
    setCustomSkipped(customQuestions.length === 0);
    setShowResults(true);
  };

  // С экрана результатов возвращаемся на последний шаг формы; «Назад» ведёт к вопросам
  const handleEdit = () => {
    setDirection(-1);
    setCurrentStep(QUESTIONS.length - 1);
    setIsCustomStep(true);
    setShowResults(false);
    setCustomSkipped(false);
  };

  // Данные по ссылке уже лежат в состоянии: остаётся выйти из режима просмотра, убрать ?data и открыть форму; LS обновит автосохранение
  const applyShared = () => {
    setReplaceConflicts(null);
    setViewMode(false);
    window.history.replaceState(null, '', window.location.pathname);
    handleEdit();
  };

  // Данные из ссылки заменяют форму в LS; если там что-то заполнено иначе, сначала предупреждаем
  const handleEditShared = () => {
    const local = readStoredData();
    const conflicts = local && sharedData ? findConflicts(local, sharedData) : [];
    if (conflicts.length) setReplaceConflicts(conflicts);
    else applyShared();
  };

  // Перенос данных из ссылки в LS этого браузера; ?data убираем из адреса сразу, чтобы после перезагрузки открылись уже сохранённые данные
  const importShared = () => {
    if (!sharedData) return;
    localStorage.setItem(STORAGE_KEY, encodeBase64(JSON.stringify(sharedData)));
    window.history.replaceState(null, '', window.location.pathname);
    setConfirmImport(false);
    setImportDone(true);
  };

  // Если в LS уже что-то есть, сначала предупреждаем о замене
  const handleImportShared = () => {
    if (hasOwnData) setConfirmImport(true);
    else importShared();
  };

  const handleShare = () => {
    const encoded = encodeBase64(JSON.stringify(buildData()));
    const url = `${window.location.origin}${window.location.pathname}?data=${encoded}`;
    setShareUrl(url);
    setShowSharePopup(true);

    // Устанавливаем фокус на textarea после открытия попапа
    setTimeout(() => {
      textareaRef.current?.focus();
      textareaRef.current?.select();
    }, 100);

    // Попытка копировать с fallback
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).catch(() => {
        // Если не сработало, используем fallback
        fallbackCopyTextToClipboard(url);
      });
    } else {
      // Если Clipboard API недоступен
      fallbackCopyTextToClipboard(url);
    }
  };

  const fallbackCopyTextToClipboard = (text: string) => {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.top = '0';
    textArea.style.left = '0';
    textArea.style.width = '2em';
    textArea.style.height = '2em';
    textArea.style.padding = '0';
    textArea.style.border = 'none';
    textArea.style.outline = 'none';
    textArea.style.boxShadow = 'none';
    textArea.style.background = 'transparent';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try {
      document.execCommand('copy');
    } catch (err) {
      console.error('Fallback: Could not copy text', err);
    }
    document.body.removeChild(textArea);
  };

  const handleStartOwn = () => {
    window.location.href = window.location.origin + window.location.pathname;
  };

  const handleNameSubmit = () => {
    if (userName.trim() && decorations.length) {
      setDirection(1);
      setShowWelcome(false);
      saveToLocalStorage();
    }
  };

  const handleKeyPressName = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleNameSubmit();
    }
  };

  if (!isReady) {
    return (
      <div className="min-h-screen bg-[#0a0a1a] text-white relative overflow-hidden">
        <AnimatedDecorations decorations={decorations} starSeed={starSeed} revealed={false} />
      </div>
    );
  }

  if (isUnknownLink) {
    return (
      <div className="min-h-screen bg-[#0a0a1a] text-white flex items-center justify-center p-4 relative overflow-hidden">
        <AnimatedDecorations decorations={decorations} starSeed={starSeed} />
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-3xl relative z-10 bg-[#1a1a3e] border-4 border-[#4a4aff] pixel-border p-8 text-center"
        >
          <h1 className="pixel-question text-[#ffd700] mb-6">Неизвестный формат ссылки</h1>
          <p className="pixel-answer text-white/80 mb-8">Эту ссылку не получится открыть: она создана в другой версии итогов или повреждена.</p>
          <a
            href={window.location.pathname}
            className="pixel-button inline-block bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-3 border-2 border-[#c8c8e0]"
          >
            Подвести итоги года
          </a>
        </motion.div>
      </div>
    );
  }

  if (showResults) {
    return (
      <div className="min-h-screen bg-[#0a0a1a] text-white relative overflow-hidden">
        <AnimatedDecorations decorations={decorations} starSeed={starSeed} />

        <div className="container mx-auto px-4 py-12 max-w-4xl relative z-10">
          <motion.h1
            initial={{ opacity: 0, y: -50 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-center mb-4 pixel-title text-[#ffd700]"
          >
            ИТОГИ ГОДА 2026
          </motion.h1>

          {userName && (
            <motion.h2
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="text-center mb-12 pixel-subtitle text-[#4a4aff] text-2xl"
            >
              {userName}
            </motion.h2>
          )}

          <div className="space-y-8">
            {(viewMode ? viewModeQuestions : QUESTIONS).map((question, idx) => {
              const answer = answers[question.id];
              if (!answer || (Array.isArray(answer) && answer.filter(a => a && a.trim()).length === 0)) return null;

              return (
                <motion.div
                  key={question.id}
                  initial={{ opacity: 0, x: -50 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: idx * 0.1 }}
                  className="bg-[#1a1a3e] border-4 border-[#ffd700] p-6 pixel-border"
                >
                  <h3 className="pixel-question text-[#ffd700] mb-4">🏆 {question.text}</h3>
                  {question.type === 'single' && answer.filter(a => a && a.trim()).length === 1 ? (
                    <p className="pixel-answer text-white">{answer.find(a => a && a.trim())}</p>
                  ) : (
                    <ol className="space-y-2.5">
                      {answer.filter(a => a && a.trim()).map((ans, i) => (
                        <li key={i} className="pixel-answer text-white flex gap-[1ch]">
                          <span className="shrink-0">{i + 1}.</span>
                          <span className="min-w-0 break-words">{ans}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </motion.div>
              );
            })}

            {customQuestions.map((custom, idx) => (
              <motion.div
                key={`custom-${idx}`}
                initial={{ opacity: 0, x: -50 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: ((viewMode ? viewModeQuestions : QUESTIONS).length + idx) * 0.1 }}
                className="bg-[#1a1a3e] border-4 border-[#ff69b4] p-6 pixel-border"
              >
                <h3 className="pixel-question text-[#ff69b4] mb-4">✨ {custom.question}</h3>
                {custom.answer.length > 1 ? (
                  <ol className="space-y-2.5">
                    {custom.answer.map((line, i) => (
                      <li key={i} className="pixel-answer text-white flex gap-[1ch]">
                        <span className="shrink-0">{i + 1}.</span>
                        <span className="min-w-0 break-words">{line}</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="pixel-answer text-white">{custom.answer[0]}</p>
                )}
              </motion.div>
            ))}
          </div>

          <div className="flex justify-center mt-12">
            {viewMode && canImport ? (
              <button
                onClick={handleImportShared}
                className="pixel-button bg-[#0a0a1a] hover:bg-[#2a2a5e] text-white px-8 py-4 border-4 border-[#c8c8e0] transition-all hover:scale-105"
              >
                Сохранить себе
              </button>
            ) : viewMode && canEditShared ? (
              <button
                onClick={handleEditShared}
                className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-8 py-4 border-4 border-[#c8c8e0] transition-all hover:scale-105"
              >
                Редактировать
              </button>
            ) : viewMode ? (
              <button
                onClick={handleStartOwn}
                className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-8 py-4 border-4 border-[#c8c8e0] transition-all hover:scale-105"
              >
                <Sparkles className="inline mr-2" />
                {hasOwnData ? 'К моим итогам' : 'Подвести свои итоги'}
              </button>
            ) : (
              <div className="flex flex-wrap justify-center gap-4">
                <button
                  onClick={handleEdit}
                  className="pixel-button bg-[#0a0a1a] hover:bg-[#2a2a5e] text-white px-8 py-4 border-4 border-[#c8c8e0] transition-all hover:scale-105"
                >
                  Редактировать
                </button>
                <button
                  onClick={handleShare}
                  className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-8 py-4 border-4 border-[#c8c8e0] transition-all hover:scale-105"
                >
                  <Share2 className="inline mr-2" style={{ marginTop: -5 }} />{' '}
                  Поделиться
                </button>
              </div>
            )}
          </div>

          {confirmImport && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4"
              onClick={() => setConfirmImport(false)}
            >
              <motion.div
                initial={{ scale: 0.8 }}
                animate={{ scale: 1 }}
                className="bg-[#1a1a3e] border-4 border-[#ffd700] p-8 max-w-lg w-full"
                onClick={e => e.stopPropagation()}
              >
                <h3 className="pixel-question text-[#ffd700] mb-4">Сохранить себе?</h3>
                <p className="pixel-answer text-white/80 break-words">Результаты из ссылки заменят сохранённые в этом браузере.</p>
                <div className="flex flex-wrap gap-4 mt-6">
                  <button
                    type="button"
                    onClick={() => setConfirmImport(false)}
                    className="pixel-button flex-1 bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-3 border-2 border-[#c8c8e0]"
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    onClick={importShared}
                    className="pixel-button flex-1 bg-[#0a0a1a] hover:bg-[#2a2a5e] text-white px-6 py-3 border-2 border-[#ffd700]"
                  >
                    Заменить
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}

          {importDone && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
              <motion.div initial={{ scale: 0.8 }} animate={{ scale: 1 }} className="bg-[#1a1a3e] border-4 border-[#ffd700] p-8 max-w-lg w-full">
                <h3 className="pixel-question text-[#ffd700] mb-4">Сохранено</h3>
                <p className="pixel-answer text-white/80 break-words">Результаты из ссылки сохранены в этом браузере.</p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-3 mt-6 border-2 border-[#c8c8e0] w-full"
                >
                  Перезагрузить страницу
                </button>
              </motion.div>
            </motion.div>
          )}

          {replaceConflicts && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4"
              onClick={() => setReplaceConflicts(null)}
            >
              <motion.div
                initial={{ scale: 0.8 }}
                animate={{ scale: 1 }}
                className="bg-[#1a1a3e] border-4 border-[#ffd700] p-8 max-w-lg w-full"
                onClick={e => e.stopPropagation()}
              >
                <h3 className="pixel-question text-[#ffd700] mb-4">Заменить ответы?</h3>
                <p className="pixel-answer text-white/80 break-words">
                  Ответы из ссылки заменят ваши ответы в форме ({replaceConflicts.join(', ')})
                </p>
                <div className="flex flex-wrap gap-4 mt-6">
                  <button
                    type="button"
                    onClick={() => setReplaceConflicts(null)}
                    className="pixel-button flex-1 bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-3 border-2 border-[#c8c8e0]"
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    onClick={applyShared}
                    className="pixel-button flex-1 bg-[#0a0a1a] hover:bg-[#2a2a5e] text-white px-6 py-3 border-2 border-[#ffd700]"
                  >
                    Заменить
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}

          {showSharePopup && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4"
              onClick={() => setShowSharePopup(false)}
            >
              <motion.div
                initial={{ scale: 0.8 }}
                animate={{ scale: 1 }}
                className="bg-[#1a1a3e] border-4 border-[#ffd700] p-8 max-w-lg w-full"
                onClick={e => e.stopPropagation()}
              >
                <h3 className="pixel-question text-[#ffd700] mb-4">Ссылка скопирована! ✓</h3>
                <textarea
                  ref={textareaRef}
                  value={shareUrl}
                  readOnly
                  onFocus={(e) => e.target.select()}
                  className="w-full h-24 bg-[#0a0a1a] text-white border-2 border-[#c8c8e0] p-3 pixel-answer text-sm resize-none outline-none focus:border-[#ffd700]"
                />
                <button
                  onClick={() => setShowSharePopup(false)}
                  className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-3 mt-6 border-2 border-[#c8c8e0] w-full"
                >
                  Закрыть
                </button>
              </motion.div>
            </motion.div>
          )}
        </div>
      </div>
    );
  }

  const currentQuestion = !isCustomStep ? QUESTIONS[currentStep] : null;

  return (
    <div className="min-h-screen bg-[#0a0a1a] text-white flex items-center justify-center p-4 relative overflow-hidden">
      <AnimatedDecorations decorations={decorations} starSeed={starSeed} onReplace={replaceDecoration} />

      {showUnsavedCustom && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4"
          onClick={() => setShowUnsavedCustom(false)}
        >
          <motion.div
            initial={{ scale: 0.8 }}
            animate={{ scale: 1 }}
            className="bg-[#1a1a3e] border-4 border-[#ffd700] p-8 max-w-lg w-full"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="pixel-question text-[#ffd700] mb-4">Несохранённая номинация</h3>
            <p className="pixel-answer text-white/80 break-words">
              У вас есть несохранённая номинация «{tempCustomQuestion.trim() || tempCustomAnswer.trim()}». Сохраните её или удалите.
            </p>
            <button
              type="button"
              onClick={() => setShowUnsavedCustom(false)}
              className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-3 mt-6 border-2 border-[#c8c8e0] w-full"
            >
              OK
            </button>
          </motion.div>
        </motion.div>
      )}

      {showAbout && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4"
          onClick={() => setShowAbout(false)}
        >
          <motion.div
            initial={{ scale: 0.8 }}
            animate={{ scale: 1 }}
            role="dialog"
            aria-modal="true"
            className="bg-[#1a1a3e] border-4 border-[#ffd700] max-w-2xl w-full max-h-full flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-8 pb-4 touch-pan-y">
              <h3 className="pixel-question text-[#ffd700] mb-6">Что тут происходит?</h3>
              <p className="pixel-answer text-white/80">
                Это способ порефлексировать о прошедшем годе. <span className="text-[#ffd700]">Настройте значки</span>, которыми будут оформлены ваши итоги, затем <span className="text-[#ffd700]">ответьте на несколько вопросов</span> и поделитесь ссылкой на результат с друзьями, или просто сохраните её до следующего года. Если хочется отметить что-то ещё,{' '}
                <span className="text-[#ffd700]">в конце можно добавить свои уникальные номинации</span>.
              </p>
              <p className="pixel-answer text-white/80 mt-6">Вопросы:</p>
              <ol className="space-y-2.5 mt-2">
                {QUESTIONS.map(question => (
                  <li key={question.id} className="pixel-answer text-white flex gap-[1ch]">
                    <span className="shrink-0 min-w-[calc(3ch+3px)] text-right">{question.id}.</span>
                    <span className="min-w-0 break-words">{question.text}</span>
                  </li>
                ))}
                <li className="pixel-answer text-[#ffd700]">Бонус: Ваши номинации</li>
              </ol>
              <p className="pixel-answer text-white/80 mt-6">
                Ваши ответы сохраняются только в вашем браузере и в ссылке на результат. Если хотите перенести ответы в другой браузер, откройте там свою ссылку на результаты и добавьте в адрес{' '}
                <span className="text-[#ffd700]">&amp;transfer</span>
              </p>
            </div>
            <div className="flex p-8 pt-4">
              <button
                type="button"
                onClick={() => setShowAbout(false)}
                className="pixel-button flex-1 bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-3 border-2 border-[#c8c8e0]"
              >
                Понятно
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}

      {showResetConfirm && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4"
          onClick={() => setShowResetConfirm(false)}
        >
          <motion.div
            initial={{ scale: 0.8 }}
            animate={{ scale: 1 }}
            className="bg-[#1a1a3e] border-4 border-[#ffd700] p-8 max-w-lg w-full"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="pixel-question text-[#ffd700] mb-4">Сбросить всё?</h3>
            <p className="pixel-answer text-white/80">Ваше имя, ответы и свои номинации будут удалены. Значки останутся.</p>
            <div className="flex flex-wrap gap-4 mt-6">
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="pixel-button flex-1 bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-3 border-2 border-[#c8c8e0]"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="pixel-button flex-1 bg-[#0a0a1a] hover:bg-[#2a2a5e] text-white px-6 py-3 border-2 border-[#ffd700]"
              >
                Удалить
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}

      <motion.div
        className="w-full max-w-3xl relative z-10"
        initial={introPending.current ? { opacity: 0, y: 80 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: 'easeOut' }}
      >
        <AnimatePresence key={isInitialized ? 'ready' : 'loading'} mode="wait" initial={false} custom={direction}>
          {showWelcome ? (
        <motion.div
            key="welcome"
            ref={welcomeColumnRef}
            custom={direction}
            variants={SLIDE_VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.3 }}
          >
          <AnimatePresence initial={false}>
            {isBannerOpen && (
              <motion.div initial="off" animate="on" exit="exit" className="relative">
                <motion.div variants={BANNER_SLOT_VARIANTS} className="previous-year-slot">
                  <motion.div ref={bannerRef} variants={BANNER_CRT_VARIANTS} className="previous-year-banner">
                    <div className="previous-year-banner__text">
                      Похоже, тут{' '}
                      <a href={previousYearUrl ?? PREVIOUS_YEAR_PATH} className="previous-year-banner__link">
                        ваши итоги 2025
                      </a>
                      <span className="previous-year-banner__note">(это не точно)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsBannerOpen(false)}
                      aria-label="Закрыть"
                      className="previous-year-banner__close"
                    >
                      <svg viewBox="0 0 7 7" className="previous-year-banner__cross" aria-hidden="true">
                        <path d="M0 0h1v1H0zM1 1h1v1H1zM2 2h1v1H2zM3 3h1v1H3zM4 4h1v1H4zM5 5h1v1H5zM6 6h1v1H6zM6 0h1v1H6zM5 1h1v1H5zM4 2h1v1H4zM2 4h1v1H2zM1 5h1v1H1zM0 6h1v1H0z" />
                      </svg>
                    </button>
                  </motion.div>
                </motion.div>
                <motion.div variants={BANNER_GAP_VARIANTS} />

                {/* Мигающая точка с лучами перед включением экрана */}
                <div className="previous-year-spark" style={{ top: bannerSparkTop }}>
                  <motion.div variants={BANNER_SPARK_VARIANTS} className="previous-year-spark__dot">
                    <span className="previous-year-spark__ray previous-year-spark__ray--h" />
                    <span className="previous-year-spark__ray previous-year-spark__ray--v" />
                    <span className="previous-year-spark__ray previous-year-spark__ray--d1" />
                    <span className="previous-year-spark__ray previous-year-spark__ray--d2" />
                  </motion.div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <motion.div
            initial={direction < 0 ? false : { opacity: 0, y: 50 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="space-y-8"
          >
            <div className="text-center mb-8">
              <h1 className="pixel-title text-[#ffd700]">
                ИТОГИ ГОДА 2026
              </h1>

              <p className="pixel-subtitle text-white/80 mt-4">
                Подведите итоги&nbsp;года
                <br className="desktop-break" />
                {' '}и&nbsp;поделитесь ими с&nbsp;друзьями
                <br />
                <button
                  type="button"
                  onClick={() => setShowAbout(true)}
                  className="inline-flex items-center gap-2 mt-3 text-[#ffd700] underline hover:text-white cursor-pointer"
                >
                  <CircleHelp size="1.2em" aria-hidden="true" />
                  Что тут происходит?
                </button>
              </p>
            </div>

            <div className="space-y-8">
              <div>
                <div className="flex items-stretch gap-3">
                  <input
                    type="text"
                    value={userName}
                    onChange={e => setUserName(e.target.value)}
                    className="pixel-input min-w-0 flex-1 bg-[#1a1a3e] text-white border-4 border-[#5a5aa8] p-6 focus:border-[#ffd700] outline-none"
                    placeholder="Введите ваше имя..."
                    aria-label="Как вас зовут?"
                    autoFocus
                    onKeyPress={handleKeyPressName}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setDecorations(createDecorations(decorations.map(item => item.emoji)));
                      // Первая генерация звёзды не меняет: они уже на экране
                      if (decorations.length) setStarSeed(starSeed + 1);
                    }}
                    aria-label={decorations.length ? 'Поменять значки' : 'Создать значки'}
                    title={decorations.length ? 'Поменять значки' : 'Создать значки'}
                    className="pixel-button input-side-button flex items-center justify-center bg-[#5a5aa8] hover:bg-[#7070b8] text-white border-4 border-[#c8c8e0] transition-all hover:scale-105"
                  >
                    {decorations.length ? <Shuffle size={40} /> : <Sparkles size={40} />}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-4 mt-12">
                {hasProgress && (
                  <button
                    type="button"
                    onClick={() => setShowResetConfirm(true)}
                    className="pixel-button bg-[#0a0a1a] hover:bg-[#2a2a5e] text-white/80 px-6 py-4 border-4 border-[#5a5aa8] transition-all"
                  >
                    Сбросить всё
                  </button>
                )}
                <button
                  onClick={handleNameSubmit}
                  disabled={!userName.trim() || !decorations.length}
                  className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] disabled:bg-[#222244] disabled:border-[#434355] disabled:text-[#5b5b6c] disabled:cursor-not-allowed text-white px-6 py-4 border-4 border-[#c8c8e0] transition-all hover:scale-105"
                >
                  Подвести итоги {'>'}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
          ) : !isCustomStep ? (
            <motion.div
              key={currentStep}
              custom={direction}
              variants={SLIDE_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.3 }}
              className="space-y-8"
            >
              <div className="text-center mb-8">
                <div className="pixel-counter text-[#ffd700] mb-4">
                  {currentStep + 1} / {QUESTIONS.length}
                </div>
                <h2 className="pixel-title text-[#ffd700]">{currentQuestion?.text}</h2>
              </div>

              <div className="space-y-4">
                {currentQuestion && (
                  <AnswerLines
                    values={answers[currentQuestion.id] || []}
                    minLines={currentQuestion.type === 'multiple' ? 3 : 1}
                    onChange={(index, value) => handleAnswerChange(currentQuestion.id, value, index)}
                    onAdd={newIndex => handleAddAnswerLine(currentQuestion.id, newIndex)}
                    onRemove={index =>
                      setAnswers(prev => ({ ...prev, [currentQuestion.id]: (prev[currentQuestion.id] || []).filter((_, i) => i !== index) }))
                    }
                    onEnter={count => count === 1 && handleNext()}
                    borderClass="border-[#5a5aa8]"
                    autoFocus
                  />
                )}
              </div>

              <div className="flex justify-between items-center mt-12">
                <button
                  onClick={handlePrev}
                  className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] disabled:bg-[#222244] disabled:border-[#434355] disabled:text-[#5b5b6c] disabled:cursor-not-allowed text-white px-6 py-4 border-4 border-[#c8c8e0] transition-all hover:scale-105"
                >
                  {'<'} Назад
                </button>

                <button
                  onClick={handleNext}
                  className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-4 border-4 border-[#c8c8e0] transition-all hover:scale-105"
                >
                  {hasCurrentAnswer() ? (currentStep === QUESTIONS.length - 1 ? 'Далее >' : 'Дальше >') : 'Пропустить >'}
                </button>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="custom"
              custom={direction}
              variants={SLIDE_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.3 }}
              className="space-y-8"
            >
              <div className="text-center mb-8">
                <h2 className="pixel-title text-[#ff69b4]">
                  Ваши номинации ({customInputCount} / 3)
                </h2>
                <p className="pixel-subtitle text-white/60 mt-4">
                  Добавьте свои уникальные номинации или пропустите
                </p>
              </div>

              {customInputCount < 3 && (
                <div className="space-y-4">
                  <input
                    type="text"
                    ref={customTitleRef}
                    value={tempCustomQuestion}
                    onChange={e => setTempCustomQuestion(e.target.value)}
                    className="pixel-input w-full bg-[#1a1a3e] text-white border-4 border-[#b0709a] p-6 focus:border-[#ffd700] outline-none"
                    placeholder="Название номинации..."
                    autoFocus
                  />
                  <AnswerLines
                    values={tempCustomAnswers}
                    minLines={1}
                    onChange={(index, value) =>
                      setTempCustomAnswers(prev => {
                        const next = [...prev];
                        next[index] = value;
                        return next;
                      })
                    }
                    onAdd={newIndex =>
                      setTempCustomAnswers(prev => Array.from({ length: newIndex + 1 }, (_, i) => prev[i] ?? ''))
                    }
                    onRemove={index => setTempCustomAnswers(prev => prev.filter((_, i) => i !== index))}
                    onEnter={handleAddCustomQuestion}
                    borderClass="border-[#b0709a]"
                  />
                  <button
                    onClick={handleAddCustomQuestion}
                    disabled={!tempCustomQuestion.trim() || !tempCustomAnswer}
                    className="pixel-button bg-[#b0709a] hover:bg-[#c088aa] disabled:bg-[#3c2940] disabled:border-[#434355] disabled:text-[#5b5b6c] disabled:cursor-not-allowed text-white px-6 py-4 border-4 border-[#c8c8e0] w-full transition-all hover:scale-105"
                  >
                    Сохранить номинацию
                  </button>
                </div>
              )}

              {customQuestions.length > 0 && (
                <div className="space-y-3 mt-6">
                  <h3 className="pixel-subtitle text-[#ffd700]">Добавлено:</h3>
                  {customQuestions.map((cq, idx) => (
                    <div key={idx} className="flex items-center gap-4 bg-[#1a1a3e] border-2 border-[#ff69b4] p-4">
                      <div className="flex-1 min-w-0 break-words">
                        <div className="pixel-answer text-[#ff69b4]">{cq.question}</div>
                        {cq.answer.map((line, i) => (
                          <div key={i} className="pixel-answer text-white/80 text-sm mt-1.5 flex gap-[1ch]">
                            {cq.answer.length > 1 && <span className="shrink-0">{i + 1}.</span>}
                            <span className="min-w-0 break-words">{line}</span>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomQuestion(idx)}
                        aria-label="Удалить номинацию"
                        className="previous-year-banner__close"
                      >
                        <svg viewBox="0 0 7 7" className="previous-year-banner__cross" aria-hidden="true">
                          <path d="M0 0h1v1H0zM1 1h1v1H1zM2 2h1v1H2zM3 3h1v1H3zM4 4h1v1H4zM5 5h1v1H5zM6 6h1v1H6zM6 0h1v1H6zM5 1h1v1H5zM4 2h1v1H4zM2 4h1v1H2zM1 5h1v1H1zM0 6h1v1H0z" />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-between items-center mt-12">
                <button
                  onClick={handlePrev}
                  className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-4 border-4 border-[#c8c8e0] transition-all hover:scale-105"
                >
                  {'<'} Назад
                </button>

                <button
                  onClick={handleShowResults}
                  className="pixel-button bg-[#5a5aa8] hover:bg-[#7070b8] text-white px-6 py-4 border-4 border-[#c8c8e0] transition-all hover:scale-105"
                >
                  Показать результаты <Sparkles className="inline" style={{marginTop: -5}} />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
