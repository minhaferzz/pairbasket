// Configures release signing for Android (Gradle) and iOS (Xcode) during `expo prebuild`
// when CI secrets/environment variables are provided, while keeping local debug and
// unsigned prebuilds working without any secrets.
const { withAppBuildGradle, withXcodeProject } = require('expo/config-plugins');

const ANDROID_MARKER = '// PairBasket: release signing (plugins/withReleaseSigning.js)';

function quoteXcodeValue(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function applyAndroidReleaseSigning(source) {
  if (source.includes(ANDROID_MARKER)) return source;

  const signingDebugBlock = /(signingConfigs\s*\{\s*\n\s*debug\s*\{[\s\S]*?\n(\s*)\})/;
  if (!signingDebugBlock.test(source)) {
    throw new Error('withReleaseSigning: could not find signingConfigs.debug block in android/app/build.gradle.');
  }

  let next = source.replace(signingDebugBlock, (_match, prefix, indent) => {
    const inner = `${indent}    `;
    return `${prefix}
${indent}release {
${indent}    ${ANDROID_MARKER}
${indent}    if (System.getenv('ANDROID_KEYSTORE_PATH')) {
${inner}    storeFile file(System.getenv('ANDROID_KEYSTORE_PATH'))
${inner}    storePassword System.getenv('ANDROID_KEYSTORE_PASSWORD')
${inner}    keyAlias System.getenv('ANDROID_KEY_ALIAS')
${inner}    keyPassword System.getenv('ANDROID_KEY_PASSWORD')
${indent}    }
${indent}}`;
  });

  const buildTypesRelease =
    /(buildTypes\s*\{[\s\S]*?\n\s*release\s*\{[\s\S]*?\n(\s*))signingConfig\s+signingConfigs\.debug/;
  if (!buildTypesRelease.test(next)) {
    throw new Error(
      'withReleaseSigning: could not find buildTypes.release signingConfig signingConfigs.debug in android/app/build.gradle.'
    );
  }

  next = next.replace(
    buildTypesRelease,
    (_match, prefix) =>
      `${prefix}signingConfig System.getenv('ANDROID_KEYSTORE_PATH') ? signingConfigs.release : signingConfigs.debug`
  );

  return next;
}

function applyIosReleaseSigning(project, env = process.env) {
  const teamId = env.IOS_DEVELOPMENT_TEAM?.trim();
  const profileName = env.IOS_PROVISIONING_PROFILE_NAME?.trim();

  if (!teamId && !profileName) {
    return project;
  }
  if (!teamId || !profileName) {
    throw new Error('withReleaseSigning: IOS_DEVELOPMENT_TEAM and IOS_PROVISIONING_PROFILE_NAME must both be set.');
  }

  const target = project.getFirstTarget();
  if (!target?.firstTarget?.buildConfigurationList) {
    throw new Error('withReleaseSigning: could not locate the main iOS target in the Xcode project.');
  }

  const configList = project.pbxXCConfigurationList()?.[target.firstTarget.buildConfigurationList];
  const configs = project.pbxXCBuildConfigurationSection() || {};
  const releaseRefs = (configList?.buildConfigurations || []).filter((ref) => configs[ref.value]?.name === 'Release');

  if (releaseRefs.length === 0) {
    throw new Error('withReleaseSigning: could not find Release build configuration for the main iOS target.');
  }

  const quotedTeamId = quoteXcodeValue(teamId);
  const quotedProfileName = quoteXcodeValue(profileName);

  for (const ref of releaseRefs) {
    const settings = configs[ref.value].buildSettings;
    settings.CODE_SIGN_STYLE = 'Manual';
    settings.DEVELOPMENT_TEAM = quotedTeamId;
    settings.CODE_SIGN_IDENTITY = '"Apple Distribution"';
    settings['"CODE_SIGN_IDENTITY[sdk=iphoneos*]"'] = '"Apple Distribution"';
    settings.PROVISIONING_PROFILE_SPECIFIER = quotedProfileName;
  }

  const pbxProjectSection = project.pbxProjectSection();
  const rootProjectKey = Object.keys(pbxProjectSection || {}).find((key) => !key.endsWith('_comment'));
  if (rootProjectKey) {
    const projectObj = pbxProjectSection[rootProjectKey];
    projectObj.attributes = projectObj.attributes || {};
    projectObj.attributes.TargetAttributes = projectObj.attributes.TargetAttributes || {};
    projectObj.attributes.TargetAttributes[target.uuid] = {
      ...(projectObj.attributes.TargetAttributes[target.uuid] || {}),
      ProvisioningStyle: 'Manual',
      DevelopmentTeam: quotedTeamId,
    };
  }

  return project;
}

function withReleaseSigning(config) {
  config = withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error('withReleaseSigning expects a Groovy android/app/build.gradle.');
    }
    cfg.modResults.contents = applyAndroidReleaseSigning(cfg.modResults.contents);
    return cfg;
  });

  config = withXcodeProject(config, (cfg) => {
    applyIosReleaseSigning(cfg.modResults, process.env);
    return cfg;
  });

  return config;
}

withReleaseSigning.applyAndroidReleaseSigning = applyAndroidReleaseSigning;
withReleaseSigning.applyIosReleaseSigning = applyIosReleaseSigning;

module.exports = withReleaseSigning;
