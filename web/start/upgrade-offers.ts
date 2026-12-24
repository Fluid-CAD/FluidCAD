import type { AppPreferences, AppPreferenceValues } from '../../server/src/project-store/app-preferences.ts';
import { Semver } from '../../server/src/packages/semver.ts';
import type { EngineVersions } from './engine-versions.ts';

type Choices = AppPreferenceValues['upgrade-choices'];

const isChoices = (value: unknown): value is Choices =>
  typeof value === 'object' && value !== null && Object.values(value).every((choice) => typeof choice === 'object' && choice !== null);

/** Which projects are offered a newer version, as on the desktop: `EngineUpgrade.promptFor` in `launcher/src/engine/upgrade.ts`. */
export class UpgradeOffers {
  constructor(private readonly preferences: AppPreferences) {}

  /** The version to offer the project, null for none, or for one the user said no to. */
  async for(projectId: string, pin: string | null, versions: EngineVersions): Promise<string | null> {
    const version = versions.upgradeFor(pin);
    const { declined, muted } = (await this.choices())[projectId] ?? {};
    const said = Semver.parse(declined ?? '');
    return version === null || muted === true || (said !== null && Semver.parse(version).compareTo(said) <= 0) ? null : version;
  }

  /** Not `version`, and no word of it until there is a newer one. */
  async decline(projectId: string, version: string): Promise<void> {
    const choices = await this.choices();
    await this.preferences.set('upgrade-choices', { ...choices, [projectId]: { ...choices[projectId], declined: version } });
  }

  /** No word of newer versions for this project again. */
  async mute(projectId: string): Promise<void> {
    const choices = await this.choices();
    await this.preferences.set('upgrade-choices', { ...choices, [projectId]: { ...choices[projectId], muted: true } });
  }

  async forget(projectId: string): Promise<void> {
    const { [projectId]: said, ...others } = await this.choices();
    if (said !== undefined) {
      await this.preferences.set('upgrade-choices', others);
    }
  }

  private async choices(): Promise<Choices> {
    return await this.preferences.get('upgrade-choices', isChoices) ?? {};
  }
}
