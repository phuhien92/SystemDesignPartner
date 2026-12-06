export type InstallKind = "homebrew" | "downloaded";

export type UpdateOffer = {
  /** Without a leading "v", such as "1.1.0". */
  version: string;
  releasePage: string;
  /** This Mac's disk image on the release. */
  dmgUrl: string;
};

export type UpdateStatus = {
  /** False in a copy run from source: nothing is checked. */
  enabled: boolean;
  installed: string;
  install: InstallKind;
  checking: boolean;
  /** When the last successful check finished, in epoch milliseconds. */
  checkedAt: number | null;
  /** The newest check failed. An offer from an earlier check stays. */
  failed: boolean;
  offer: UpdateOffer | null;
};
