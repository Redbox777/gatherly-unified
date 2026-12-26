const { withAndroidManifest, withDangerousMod } = require("@expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const LEGACY_RULES = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
  <exclude domain="database" path="RKStorage" />
  <exclude domain="sharedpref" path="SecureStore" />
  <exclude domain="file" path="mavika-attachments" />
  <exclude domain="file" path="SQLite" />
</full-backup-content>
`;

const ANDROID_12_RULES = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
    <exclude domain="database" path="RKStorage" />
    <exclude domain="sharedpref" path="SecureStore" />
    <exclude domain="file" path="mavika-attachments" />
  <exclude domain="file" path="SQLite" />
  </cloud-backup>
  <device-transfer>
    <exclude domain="database" path="RKStorage" />
    <exclude domain="sharedpref" path="SecureStore" />
    <exclude domain="file" path="mavika-attachments" />
  <exclude domain="file" path="SQLite" />
  </device-transfer>
</data-extraction-rules>
`;

module.exports = function withMavikaBackupRules(config) {
  config = withAndroidManifest(config, config => {
    const application = config.modResults.manifest.application?.[0];
    if (!application) throw new Error("MAVIKA Android application manifest entry was not found.");
    application.$ = application.$ || {};
    application.$["android:allowBackup"] = "true";
    application.$["android:fullBackupContent"] = "@xml/mavika_backup_rules";
    application.$["android:dataExtractionRules"] = "@xml/mavika_data_extraction_rules";
    return config;
  });

  return withDangerousMod(config, ["android", async config => {
    const xmlDirectory = path.join(
      config.modRequest.platformProjectRoot,
      "app",
      "src",
      "main",
      "res",
      "xml"
    );
    fs.mkdirSync(xmlDirectory, { recursive: true });
    fs.writeFileSync(path.join(xmlDirectory, "mavika_backup_rules.xml"), LEGACY_RULES);
    fs.writeFileSync(path.join(xmlDirectory, "mavika_data_extraction_rules.xml"), ANDROID_12_RULES);
    return config;
  }]);
};
