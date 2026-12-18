// Pinned downloads for the Piper voice engine. Checksums are SHA-256 of the files served by the URLs below,
// computed once from the official release over HTTPS. A mismatch makes installPiper fail.

/** Official rhasspy/piper release. */
export const PIPER_RELEASE = '2023.11.14-2';
const PIPER_BASE = `https://github.com/rhasspy/piper/releases/download/${PIPER_RELEASE}`;

export interface Asset {
  url: string;
  sha256: string;
  file: string;
}

export const PIPER_BINARIES: Record<string, Asset | undefined> = {
  'win32-x64': {
    file: 'piper_windows_amd64.zip',
    url: `${PIPER_BASE}/piper_windows_amd64.zip`,
    sha256: 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea'
  },
  'linux-x64': {
    file: 'piper_linux_x86_64.tar.gz',
    url: `${PIPER_BASE}/piper_linux_x86_64.tar.gz`,
    sha256: 'a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992'
  },
  'darwin-x64': {
    file: 'piper_macos_x64.tar.gz',
    url: `${PIPER_BASE}/piper_macos_x64.tar.gz`,
    sha256: 'ced85c0a3df13945b1e623b878a48fdc2854d5c485b4b67f62857cf551deaf8b'
  },
  'darwin-arm64': {
    file: 'piper_macos_aarch64.tar.gz',
    url: `${PIPER_BASE}/piper_macos_aarch64.tar.gz`,
    sha256: '6b1eb03b3735946cb35216e063e7eebcc33a6bbf5dd96ec0217959bf1cdcb0cc'
  }
};

export const PIPER_DEFAULT_VOICE = 'en_US-lessac-medium';
const VOICE_BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium';

export const PIPER_VOICES: Record<string, { model: Asset; config: Asset } | undefined> = {
  [PIPER_DEFAULT_VOICE]: {
    model: {
      file: `${PIPER_DEFAULT_VOICE}.onnx`,
      url: `${VOICE_BASE}/${PIPER_DEFAULT_VOICE}.onnx`,
      sha256: '5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f'
    },
    config: {
      file: `${PIPER_DEFAULT_VOICE}.onnx.json`,
      url: `${VOICE_BASE}/${PIPER_DEFAULT_VOICE}.onnx.json`,
      // Verified 2026-12-18: SHA-256 of the 4885-byte file; its git blob id matches the Hugging Face tree (c67cea2c).
      sha256: 'efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0'
    }
  }
};
