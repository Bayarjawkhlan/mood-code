import type { ConfigContext, ExpoConfig } from 'expo/config'

const easProjectId = process.env.EAS_PROJECT_ID

export default ({ config }: ConfigContext): ExpoConfig => ({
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
      backgroundColor: '#262A33'
    }
  },
  // The English permission texts live in infoPlist and the expo-camera plugin; these are their German versions.
  locales: {
    de: {
      ios: {
        NSCameraUsageDescription:
          'Mood Code nutzt die Kamera, um den Kopplungscode zu scannen, den dein Computer anzeigt.',
        NSLocalNetworkUsageDescription:
          'Mood Code verbindet sich über dein lokales Netzwerk mit der Mood-Code-App auf deinem Computer.'
      }
    }
  },
  plugins: [
    'expo-router',
    ['expo-localization', { supportedLocales: { ios: ['en', 'de'], android: ['en', 'de'] } }],
    'expo-status-bar',
    'expo-secure-store',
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
        cameraPermission: 'Mood Code uses the camera to scan the pairing code shown on your computer.',
        microphonePermission: false,
        recordAudioAndroid: false
      }
    ],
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
