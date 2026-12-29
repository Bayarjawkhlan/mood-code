import type { ConfigContext, ExpoConfig } from 'expo/config'
import { type ConfigPlugin, withPodfile } from 'expo/config-plugins'

const easProjectId = process.env.EAS_PROJECT_ID

// Every plugin that names a permission gets the same text: one set to false deletes the key another one needs.
const CAMERA_PERMISSION =
  'Mood Code uses the camera to scan the pairing code shown on your computer and to take photos for your prompts.'
const MICROPHONE_PERMISSION = 'Mood Code uses the microphone to turn what you say into a prompt.'
const SPEECH_PERMISSION = 'Mood Code turns what you say into text for your prompts.'
const PHOTOS_PERMISSION = 'Mood Code attaches the photos you choose to a prompt.'
const FACE_ID_PERMISSION =
  'Mood Code checks that it is you before it opens a terminal, merges, discards changes or allows Full access.'

// Xcode 27 rejects any pod target below iOS 15, and some pods still declare 11.0 to 13.4.
const MIN_POD_DEPLOYMENT_TARGET = '15.1'

const withMinPodDeploymentTarget: ConfigPlugin = (config) =>
  withPodfile(config, (podfile) => {
    if (podfile.modResults.contents.includes('MIN_POD_DEPLOYMENT_TARGET')) return podfile
    podfile.modResults.contents = podfile.modResults.contents.replace(
      /(\n(\s*)react_native_post_install\([\s\S]*?\n\s*\))/,
      `$1
$2# MIN_POD_DEPLOYMENT_TARGET
$2installer.pods_project.targets.each do |target|
$2  target.build_configurations.each do |build_config|
$2    if Gem::Version.new(build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] || '0') < Gem::Version.new('${MIN_POD_DEPLOYMENT_TARGET}')
$2      build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '${MIN_POD_DEPLOYMENT_TARGET}'
$2    end
$2  end
$2end`
    )
    return podfile
  })

export default ({ config }: ConfigContext): ExpoConfig =>
  withMinPodDeploymentTarget({
    ...config,
    name: 'Mood Code',
    slug: 'mood-code',
    version: '0.1.0',
    scheme: 'moodcode',
    orientation: 'portrait',
    icon: './assets/icon.png',
    userInterfaceStyle: 'automatic',
    ios: {
      bundleIdentifier: 'app.moodcode.mobile',
      supportsTablet: false,
      icon: './assets/icon.png',
      infoPlist: {
        NSLocalNetworkUsageDescription:
          'Mood Code connects to the Mood Code app on your computer over your local network.',
        NSAppTransportSecurity: {
          NSAllowsLocalNetworking: true
        },
        ITSAppUsesNonExemptEncryption: false
      }
    },
    android: {
      package: 'app.moodcode.mobile',
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon.png',
        backgroundColor: '#ECE9E2'
      }
    },
    // The English permission texts live in infoPlist and the constants above; these are their German versions.
    locales: {
      de: {
        ios: {
          NSCameraUsageDescription:
            'Mood Code nutzt die Kamera, um den Kopplungscode zu scannen, den dein Computer anzeigt, und um Fotos für deine Prompts aufzunehmen.',
          NSLocalNetworkUsageDescription:
            'Mood Code verbindet sich über dein lokales Netzwerk mit der Mood-Code-App auf deinem Computer.',
          NSMicrophoneUsageDescription: 'Mood Code nutzt das Mikrofon, um Gesprochenes in einen Prompt zu verwandeln.',
          NSSpeechRecognitionUsageDescription: 'Mood Code wandelt Gesprochenes in Text für deine Prompts um.',
          NSPhotoLibraryUsageDescription: 'Mood Code hängt die Fotos, die du auswählst, an einen Prompt an.',
          NSFaceIDUsageDescription:
            'Mood Code prüft, dass du es bist, bevor es ein Terminal öffnet, mergt, Änderungen verwirft oder Vollzugriff erlaubt.'
        }
      }
    },
    plugins: [
      'expo-router',
      ['expo-localization', { supportedLocales: { ios: ['en', 'de'], android: ['en', 'de'] } }],
      'expo-status-bar',
      'expo-video',
      ['expo-secure-store', { faceIDPermission: FACE_ID_PERMISSION }],
      ['expo-local-authentication', { faceIDPermission: FACE_ID_PERMISSION }],
      'expo-font',
      [
        'expo-splash-screen',
        {
          image: './assets/splash-icon.png',
          imageWidth: 120,
          resizeMode: 'contain',
          backgroundColor: '#FCFCFC',
          dark: {
            backgroundColor: '#282C34'
          }
        }
      ],
      [
        'expo-camera',
        {
          cameraPermission: CAMERA_PERMISSION,
          microphonePermission: MICROPHONE_PERMISSION,
          recordAudioAndroid: false
        }
      ],
      [
        'expo-image-picker',
        {
          photosPermission: PHOTOS_PERMISSION,
          cameraPermission: CAMERA_PERMISSION,
          microphonePermission: MICROPHONE_PERMISSION
        }
      ],
      [
        'expo-speech-recognition',
        {
          microphonePermission: MICROPHONE_PERMISSION,
          speechRecognitionPermission: SPEECH_PERMISSION
        }
      ],
      // Prebuild adds this plugin with its push entitlement even when it is not listed, and a free Apple team cannot sign
      // that entitlement. So it is listed, with remote notifications off until there is a project id.
      ['expo-notifications', { enableRemoteNotifications: Boolean(easProjectId) }],
      [
        'expo-build-properties',
        {
          android: {
            usesCleartextTraffic: true
          }
        }
      ]
    ],
    experiments: {
      typedRoutes: true
    },
    extra: easProjectId ? { eas: { projectId: easProjectId } } : undefined
  })
