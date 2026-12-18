// Moves the iOS app to the UIScene life cycle.
//
// iOS 27 stops at launch (EXC_BREAKPOINT in
// `_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`) when an app has no scene
// manifest. Expo SDK 57 ships the scene delegate (`ExpoAppSceneDelegate`) but its native
// template still uses the app-delegate window, so prebuild makes an app that crashes on iOS 27.
// This plugin applies what the SDK 58 template does:
//   - Info.plist: a UIApplicationSceneManifest pointing to `SceneDelegate`;
//   - AppDelegate.swift: conform to `ExpoReactNativeFactoryProvider` and stop creating the window
//     (the scene delegate creates it and starts React Native);
//   - SceneDelegate.swift: a subclass of `ExpoAppSceneDelegate`, added to the Xcode target.
// Remove this plugin after upgrading to Expo SDK 58 or later, whose template already does this.
const fs = require('fs');
const path = require('path');
const {
  IOSConfig,
  withAppDelegate,
  withDangerousMod,
  withInfoPlist,
  withXcodeProject,
} = require('expo/config-plugins');

const SCENE_DELEGATE = `internal import Expo

@objc(SceneDelegate)
class SceneDelegate: ExpoAppSceneDelegate {
  // Extension point for config plugins.
}
`;

const WINDOW_START = `#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif
`;

function withSceneManifest(config) {
  return withInfoPlist(config, (config) => {
    config.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
          },
        ],
      },
    };
    return config;
  });
}

function withSceneAppDelegate(config) {
  return withAppDelegate(config, (config) => {
    if (config.modResults.language !== 'swift') {
      throw new Error('with-scene-lifecycle: expected a Swift AppDelegate.');
    }
    let src = config.modResults.contents;
    if (!src.includes('ExpoReactNativeFactoryProvider')) {
      const declaration = 'class AppDelegate: ExpoAppDelegate {';
      if (!src.includes(declaration) || !src.includes(WINDOW_START)) {
        // Fail the prebuild rather than ship an app that crashes at launch on iOS 27.
        throw new Error(
          'with-scene-lifecycle: AppDelegate.swift does not match the Expo SDK 57 template; ' +
            'update the plugin (or remove it on SDK 58+).',
        );
      }
      src = src
        .replace(declaration, 'class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {')
        .replace(
          WINDOW_START,
          '    // The window is created and React Native is started by `SceneDelegate`\n' +
            '    // (scene-based life cycle, required by iOS 27).\n',
        );
    }
    config.modResults.contents = src;
    return config;
  });
}

function withSceneDelegateFile(config) {
  config = withDangerousMod(config, [
    'ios',
    (config) => {
      const projectName = IOSConfig.XcodeUtils.getProjectName(config.modRequest.projectRoot);
      const file = path.join(config.modRequest.platformProjectRoot, projectName, 'SceneDelegate.swift');
      fs.writeFileSync(file, SCENE_DELEGATE);
      return config;
    },
  ]);
  return withXcodeProject(config, (config) => {
    const project = config.modResults;
    const projectName = IOSConfig.XcodeUtils.getProjectName(config.modRequest.projectRoot);
    const filepath = `${projectName}/SceneDelegate.swift`;
    // `hasFile` misses the quoted paths the xcode package writes, so compare by hand.
    const refs = Object.values(project.pbxFileReferenceSection());
    const present = refs.some((ref) => ref && String(ref.path).replace(/"/g, '') === filepath);
    if (!present) {
      IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath, groupName: projectName, project });
    }
    return config;
  });
}

module.exports = function withSceneLifecycle(config) {
  return withSceneDelegateFile(withSceneAppDelegate(withSceneManifest(config)));
};
