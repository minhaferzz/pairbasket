import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { applyAndroidReleaseSigning, applyIosReleaseSigning } = require('../plugins/withReleaseSigning');
const xcode = require(require.resolve('xcode', { paths: [path.resolve(__dirname, '..')] }));

const SAMPLE_BUILD_GRADLE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}`;

const SAMPLE_PBXPROJ = `// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 54;
	objects = {
/* Begin PBXNativeTarget section */
		13B07F861A680F5B00A75B9A /* PairBasket */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = 13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "PairBasket" */;
			buildPhases = (
			);
			buildRules = (
			);
			dependencies = (
			);
			name = PairBasket;
			productName = PairBasket;
			productType = "com.apple.product-type.application";
		};
/* End PBXNativeTarget section */

/* Begin PBXProject section */
		83CBB9F71A601CBA00E9B192 /* Project object */ = {
			isa = PBXProject;
			attributes = {
				LastUpgradeCheck = 1130;
				TargetAttributes = {
					13B07F861A680F5B00A75B9A = {
						LastSwiftMigration = 1250;
					};
				};
			};
			buildConfigurationList = 83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "PairBasket" */;
			compatibilityVersion = "Xcode 3.2";
			developmentRegion = en;
			mainGroup = 83CBB9F61A601CBA00E9B192;
			targets = (
				13B07F861A680F5B00A75B9A /* PairBasket */,
			);
		};
/* End PBXProject section */

/* Begin XCBuildConfiguration section */
		13B07F941A680F5B00A75B9A /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				PRODUCT_BUNDLE_IDENTIFIER = com.emptytea.pairbasket;
				PRODUCT_NAME = PairBasket;
			};
			name = Debug;
		};
		13B07F951A680F5B00A75B9A /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				PRODUCT_BUNDLE_IDENTIFIER = com.emptytea.pairbasket;
				PRODUCT_NAME = PairBasket;
			};
			name = Release;
		};
		83CBBA201A601CBA00E9B192 /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "iPhone Developer";
			};
			name = Debug;
		};
		83CBBA211A601CBA00E9B192 /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "iPhone Developer";
			};
			name = Release;
		};
/* End XCBuildConfiguration section */

/* Begin XCConfigurationList section */
		13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "PairBasket" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				13B07F941A680F5B00A75B9A /* Debug */,
				13B07F951A680F5B00A75B9A /* Release */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Release;
		};
		83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "PairBasket" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				83CBBA201A601CBA00E9B192 /* Debug */,
				83CBBA211A601CBA00E9B192 /* Release */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Release;
		};
/* End XCConfigurationList section */
	};
	rootObject = 83CBB9F71A601CBA00E9B192 /* Project object */;
}
`;

describe('withReleaseSigning', () => {
  describe('applyAndroidReleaseSigning', () => {
    it('adds release signingConfig and uses it conditionally in buildTypes.release', () => {
      const result = applyAndroidReleaseSigning(SAMPLE_BUILD_GRADLE);

      expect(result).toContain('release {');
      expect(result).toContain("storeFile file(System.getenv('ANDROID_KEYSTORE_PATH'))");
      expect(result).toContain("storePassword System.getenv('ANDROID_KEYSTORE_PASSWORD')");
      expect(result).toContain("keyAlias System.getenv('ANDROID_KEY_ALIAS')");
      expect(result).toContain("keyPassword System.getenv('ANDROID_KEY_PASSWORD')");
      expect(result).toContain(
        "signingConfig System.getenv('ANDROID_KEYSTORE_PATH') ? signingConfigs.release : signingConfigs.debug"
      );

      // Debug buildType keeps signingConfigs.debug untouched.
      const buildTypesStart = result.indexOf('buildTypes');
      const debugSection = result.slice(buildTypesStart, result.indexOf('release {', buildTypesStart));
      expect(debugSection).toContain('signingConfig signingConfigs.debug');
    });

    it('is idempotent when run twice', () => {
      const once = applyAndroidReleaseSigning(SAMPLE_BUILD_GRADLE);
      const twice = applyAndroidReleaseSigning(once);
      expect(twice).toBe(once);
    });

    it('throws when signingConfigs.debug or buildTypes.release is missing', () => {
      expect(() => applyAndroidReleaseSigning('android {}')).toThrow(/signingConfigs\.debug/);
      expect(() =>
        applyAndroidReleaseSigning(`android {
          signingConfigs {
            debug {
              storeFile file('debug.keystore')
            }
          }
          buildTypes {
            release {}
          }
        }`)
      ).toThrow(/buildTypes\.release/);
    });
  });

  describe('applyIosReleaseSigning', () => {
    function loadSampleProject() {
      const project = new xcode.project('');
      const parser = require(require.resolve('xcode/lib/parser/pbxproj', { paths: [path.resolve(__dirname, '..')] }));
      project.hash = parser.parse(SAMPLE_PBXPROJ);
      return project;
    }

    it('leaves the project untouched when signing env vars are absent', () => {
      const project = loadSampleProject();
      const before = project.writeSync();
      applyIosReleaseSigning(project, {});
      expect(project.writeSync()).toBe(before);
    });

    it('throws when only one signing env var is set', () => {
      const project = loadSampleProject();
      expect(() => applyIosReleaseSigning(project, { IOS_DEVELOPMENT_TEAM: 'TEAM123456' })).toThrow(
        /IOS_DEVELOPMENT_TEAM and IOS_PROVISIONING_PROFILE_NAME/
      );
      expect(() => applyIosReleaseSigning(project, { IOS_PROVISIONING_PROFILE_NAME: 'My Profile' })).toThrow(
        /IOS_DEVELOPMENT_TEAM and IOS_PROVISIONING_PROFILE_NAME/
      );
    });

    it('configures manual Apple Distribution signing only on the main target Release config', () => {
      const project = loadSampleProject();
      applyIosReleaseSigning(project, {
        IOS_DEVELOPMENT_TEAM: 'TEAM123456',
        IOS_PROVISIONING_PROFILE_NAME: 'PairBasket App Store Profile',
      });

      const configs = project.pbxXCBuildConfigurationSection();
      const targetDebug = configs['13B07F941A680F5B00A75B9A'].buildSettings;
      const targetRelease = configs['13B07F951A680F5B00A75B9A'].buildSettings;
      const projectRelease = configs['83CBBA211A601CBA00E9B192'].buildSettings;

      expect(targetDebug.CODE_SIGN_STYLE).toBeUndefined();
      expect(targetDebug.PROVISIONING_PROFILE_SPECIFIER).toBeUndefined();

      expect(targetRelease.CODE_SIGN_STYLE).toBe('Manual');
      expect(targetRelease.DEVELOPMENT_TEAM).toBe('"TEAM123456"');
      expect(targetRelease.CODE_SIGN_IDENTITY).toBe('"Apple Distribution"');
      expect(targetRelease['"CODE_SIGN_IDENTITY[sdk=iphoneos*]"']).toBe('"Apple Distribution"');
      expect(targetRelease.PROVISIONING_PROFILE_SPECIFIER).toBe('"PairBasket App Store Profile"');

      expect(projectRelease.CODE_SIGN_STYLE).toBeUndefined();
      expect(projectRelease['"CODE_SIGN_IDENTITY[sdk=iphoneos*]"']).toBe('"iPhone Developer"');

      const attrs = project.pbxProjectSection()['83CBB9F71A601CBA00E9B192'].attributes.TargetAttributes;
      expect(attrs['13B07F861A680F5B00A75B9A'].ProvisioningStyle).toBe('Manual');
      expect(attrs['13B07F861A680F5B00A75B9A'].DevelopmentTeam).toBe('"TEAM123456"');

      // Serialized pbxproj contains properly quoted profile name with spaces.
      const serialized = project.writeSync();
      expect(serialized).toContain('PROVISIONING_PROFILE_SPECIFIER = "PairBasket App Store Profile";');
      expect(serialized).toContain('DEVELOPMENT_TEAM = "TEAM123456";');
    });
  });
});
