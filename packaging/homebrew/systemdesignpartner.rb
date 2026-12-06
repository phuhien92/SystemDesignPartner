cask "systemdesignpartner" do
  arch arm: "arm64", intel: "x64"

  version "1.0.0"
  sha256 arm:   "4c27f7816bb9c6b1e4b7bd7f37ee2e92c369bba0d4ee4edff8e0aa3677cf2998",
         intel: "e3ee298fd50675f09436e2cc7564bd8d02801a77b7f8f5bac1c59bcdd1be3941"

  url "https://github.com/phuhien92/SystemDesignPartner/releases/download/v#{version}/SystemDesignPartner-#{arch}.dmg"
  name "SystemDesignPartner"
  desc "Practise system design interviews with an AI interviewer"
  homepage "https://phuhien92.github.io/SystemDesignPartner/"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on :macos

  app "SystemDesignPartner.app"

  uninstall quit: "com.local.system-design-ai"

  zap trash: [
    "~/Library/Application Support/SystemDesignPartner",
    "~/Library/Preferences/com.local.system-design-ai.plist",
    "~/Library/Saved Application State/com.local.system-design-ai.savedState",
  ]

  caveats <<~EOS
    This app is not notarized. Open it, then use Open Anyway in System Settings
    under Privacy & Security after each install or upgrade.

    Uninstalling with --zap deletes saved interviews and app settings.
  EOS
end
