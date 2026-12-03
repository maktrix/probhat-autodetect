/**
 * User settings: the never-convert list and the detector's thresholds.
 *
 * Pure: no DOM, no network, no editor state. The store holds the settings and
 * answers questions about them; persistence is somebody else's job.
 *
 * The settings fall into two groups:
 *
 *   - **The never-convert list.** The same words the ignore list holds. It
 *     lives under its own storage key (`probhat.ignore-list`), which the
 *     ignore list has owned since Phase 3. The settings store reads and
 *     writes that list through the ignore list's own load/save helpers, so
 *     the two never disagree and the existing persistence is not clobbered.
 *
 *   - **The detector's tuning.** The confidence floor and the context
 *     density threshold, decay and radius. These were constants inside
 *     `src/core/detector.ts` until Phase 6, when they became a `tuning`
 *     parameter with the Phase 5 values as their defaults.
 *
 * The settings are stored as one JSON document under `probhat.settings`, and
 * they can be exported and imported as a file. An import that does not
 * recognise a field leaves the current value alone, so a settings file from
 * a newer version of the app does not wipe the older fields.
 */

import {
  DEFAULT_TUNING,
  type DetectorTuning,
} from '../core/detector';
import {
  IgnoreList,
  loadIgnoreList,
  saveIgnoreList,
  type StringStorage,
} from './ignorelist';

/**
 * The version of the settings document.
 *
 * Bumped when the shape changes in a way an older file cannot satisfy. An
 * import of a file with a higher version is refused rather than guessed at.
 */
export const SETTINGS_VERSION = 1;

/**
 * The key the settings document lives under.
 *
 * Deliberately distinct from the ignore list's key: the two are separate
 * documents, and writing the settings must never overwrite the list.
 */
export const SETTINGS_KEY = 'probhat.settings';

/**
 * The detector's tuning, as the user has it.
 */
export interface TuningSettings extends DetectorTuning {
  /** The context window's radius, in tokens on each side. */
  contextRadius: number;
  /** How fast a distant neighbour's weight decays. */
  contextDecay: number;
  /** The context density above which the context counts as Probhat. */
  contextDensityThreshold: number;
  /** The confidence a Probhat verdict must reach to be acted on. */
  minConfidence: number;
}

/**
 * The user's settings.
 */
export interface Settings {
  /** The detector's tuning. */
  tuning: TuningSettings;
}

/**
 * The defaults, taken from the detector's own defaults.
 */
export function defaultSettings(): Settings {
  return {
    tuning: {
      contextRadius: DEFAULT_TUNING.contextRadius,
      contextDecay: DEFAULT_TUNING.contextDecay,
      contextDensityThreshold: DEFAULT_TUNING.contextDensityThreshold,
      minConfidence: DEFAULT_TUNING.minConfidence,
    },
  };
}

/**
 * The bounds the sliders enforce.
 *
 * The detector works over these ranges; a value outside them is clamped
 * rather than rejected, because a settings file edited by hand should not
 * be able to make the detector nonsense.
 */
export const TUNING_BOUNDS = {
  contextRadius: { min: 1, max: 12, step: 1 },
  contextDecay: { min: 0.1, max: 1, step: 0.05 },
  contextDensityThreshold: { min: 0, max: 1, step: 0.05 },
  minConfidence: { min: 0, max: 1, step: 0.05 },
} as const;

/**
 * The user's settings, plus the never-convert list.
 */
export class SettingsStore {
  /** The storage the settings live in. */
  private readonly storage: StringStorage;

  /** The detector's tuning. */
  private tuning: TuningSettings;

  /** The words that are never converted. */
  readonly ignoreList: IgnoreList;

  /**
   * @param storage Where the settings live.
   * @param ignoreList The never-convert list. Loaded from storage when not
   *   supplied.
   */
  constructor(storage: StringStorage, ignoreList?: IgnoreList) {
    this.storage = storage;
    this.tuning = defaultSettings().tuning;
    this.ignoreList = ignoreList ?? loadIgnoreList(storage);
  }

  /**
   * The detector's tuning, as it stands.
   */
  getTuning(): TuningSettings {
    return { ...this.tuning };
  }

  /**
   * Change the detector's tuning.
   *
   * Every value is clamped to its bounds, so a slider cannot be dragged
   * somewhere the detector has no meaning.
   *
   * @param patch The values to change.
   */
  setTuning(patch: Partial<TuningSettings>): void {
    this.tuning = {
      contextRadius: clamp(
        patch.contextRadius ?? this.tuning.contextRadius,
        TUNING_BOUNDS.contextRadius,
      ),
      contextDecay: clamp(
        patch.contextDecay ?? this.tuning.contextDecay,
        TUNING_BOUNDS.contextDecay,
      ),
      contextDensityThreshold: clamp(
        patch.contextDensityThreshold ?? this.tuning.contextDensityThreshold,
        TUNING_BOUNDS.contextDensityThreshold,
      ),
      minConfidence: clamp(
        patch.minConfidence ?? this.tuning.minConfidence,
        TUNING_BOUNDS.minConfidence,
      ),
    };
  }

  /**
   * Put the detector's tuning back to the defaults.
   */
  resetTuning(): void {
    this.tuning = defaultSettings().tuning;
  }

  /**
   * Put every setting back to its default, including the never-convert list.
   */
  reset(): void {
    this.resetTuning();
    this.ignoreList.clear();
  }

  /**
   * Save the settings and the never-convert list.
   *
   * The list is saved through the ignore list's own helper, under the
   * ignore list's own key, so the settings document and the list never
   * overwrite each other.
   */
  save(): void {
    try {
      this.storage.setItem(SETTINGS_KEY, JSON.stringify(this.toJSON()));
    } catch {
      // A storage failure must not break the editor.
    }
    saveIgnoreList(this.ignoreList, this.storage);
  }

  /**
   * Load the settings from storage.
   *
   * A missing document leaves the defaults in place, and a corrupt one does
   * too: a broken settings file must not stop the editor from starting.
   */
  load(): void {
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(SETTINGS_KEY);
    } catch {
      return;
    }
    if (raw === null) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }

    const applied = this.applyDocument(parsed);
    if (!applied) return;
  }

  /**
   * The settings as a plain object, for the settings document.
   */
  toJSON(): SettingsDocument {
    return {
      version: SETTINGS_VERSION,
      tuning: { ...this.tuning },
      neverConvert: this.ignoreList.toArray(),
    };
  }

  /**
   * The settings as a JSON string.
   */
  toJSONString(pretty = true): string {
    return JSON.stringify(this.toJSON(), null, pretty ? 2 : 0);
  }

  /**
   * Apply a settings document.
   *
   * Fields the document does not carry keep their current values, and
   * fields it carries out of range are clamped. A document with a higher
   * version than this build understands is refused outright.
   *
   * @param document The document to apply.
   * @returns `true` when the document was applied.
   */
  applyDocument(document: unknown): boolean {
    if (!document || typeof document !== 'object') return false;
    const candidate = document as Partial<SettingsDocument>;

    if (typeof candidate.version === 'number' && candidate.version > SETTINGS_VERSION) {
      return false;
    }

    if (candidate.tuning && typeof candidate.tuning === 'object') {
      this.setTuning(candidate.tuning as Partial<TuningSettings>);
    }

    if (Array.isArray(candidate.neverConvert)) {
      this.ignoreList.load(
        candidate.neverConvert.filter((item): item is string => typeof item === 'string'),
      );
    }

    return true;
  }

  /**
   * Import settings from a JSON string.
   *
   * @param json The document to import.
   * @returns `true` when the document was applied.
   */
  importJSON(json: string): boolean {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return false;
    }
    return this.applyDocument(parsed);
  }
}

/**
 * The shape of a settings document, as exported and imported.
 */
export interface SettingsDocument {
  /** The document's version. */
  version: number;
  /** The detector's tuning. */
  tuning: TuningSettings;
  /** The words that are never converted. */
  neverConvert: string[];
}

/**
 * Clamp a number into a range.
 */
function clamp(value: number, bounds: { min: number; max: number }): number {
  if (!Number.isFinite(value)) return bounds.min;
  return Math.min(bounds.max, Math.max(bounds.min, value));
}

/**
 * Load the settings from storage.
 *
 * @param storage Where the settings live.
 */
export function loadSettings(storage: StringStorage): SettingsStore {
  const store = new SettingsStore(storage);
  store.load();
  return store;
}
