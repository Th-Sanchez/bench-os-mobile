const { withAppBuildGradle, withMainApplication } = require('expo/config-plugins');

const CONSCRYPT_ARTIFACT = 'org.conscrypt:conscrypt-android';
const CONSCRYPT_VERSION = '2.10.0';
const CONSCRYPT_DEPENDENCY = `implementation("${CONSCRYPT_ARTIFACT}:${CONSCRYPT_VERSION}")`;

const REQUIRED_IMPORTS = [
  'android.os.Build',
  'android.util.Log',
  'java.security.Security',
  'org.conscrypt.Conscrypt',
];

function addMissingImports(contents, language) {
  const suffix = language === 'java' ? ';' : '';
  const missingImports = REQUIRED_IMPORTS.filter((name) => {
    const escaped = name.replace(/\./g, '\\.');
    return !new RegExp(`^import\\s+${escaped}${suffix}\\s*$`, 'm').test(contents);
  }).map((name) => `import ${name}${suffix}`);

  if (missingImports.length === 0) {
    return contents;
  }

  const packageMatch = contents.match(/^package\s+[\w.]+;?/m);
  if (!packageMatch) {
    throw new Error('[withAndroidTls13] Could not locate package declaration in MainApplication.');
  }

  return contents.replace(
    packageMatch[0],
    `${packageMatch[0]}\n\n${missingImports.join('\n')}`
  );
}

function addConscryptInit(contents, language) {
  if (contents.includes('Conscrypt.newProviderBuilder()')) {
    return contents;
  }

  const isJava = language === 'java';
  const anchorRegex = isJava
    ? /(public\s+void\s+onCreate\(\)\s*\{[\s\S]*?super\.onCreate\(\);)/
    : /(override\s+fun\s+onCreate\(\)\s*\{[\s\S]*?super\.onCreate\(\))/;

  if (!anchorRegex.test(contents)) {
    throw new Error('[withAndroidTls13] Could not locate super.onCreate() in MainApplication.');
  }

  const initBlock = isJava
    ? [
        '',
        '    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {',
        '      try {',
        '        Security.insertProviderAt(',
        '          Conscrypt.newProviderBuilder().provideTrustManager(false).build(),',
        '          1',
        '        );',
        '      } catch (Throwable error) {',
        '        Log.w("MainApplication", "Failed to register Conscrypt TLS provider", error);',
        '      }',
        '    }',
      ].join('\n')
    : [
        '',
        '    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {',
        '      try {',
        '        Security.insertProviderAt(',
        '          Conscrypt.newProviderBuilder().provideTrustManager(false).build(),',
        '          1',
        '        )',
        '      } catch (error: Throwable) {',
        '        Log.w("MainApplication", "Failed to register Conscrypt TLS provider", error)',
        '      }',
        '    }',
      ].join('\n');

  return contents.replace(anchorRegex, `$1${initBlock}`);
}

/**
 * Bundles Conscrypt (BoringSSL) and registers it as the highest-priority Java Security
 * Provider on Android < 10 (API < 29) before any networking stack initializes.
 *
 * This enables native TLS 1.3 support in OkHttp / expo/fetch on Android 7-9 devices
 * (including custom ROMs without updated Google Play Services) while delegating
 * certificate verification to Android's system TrustManager (`provideTrustManager(false)`).
 */
function withAndroidTls13(config) {
  config = withAppBuildGradle(config, (mod) => {
    const contents = mod.modResults.contents;
    if (contents.includes(CONSCRYPT_ARTIFACT)) {
      return mod;
    }

    const dependenciesRegex = /^dependencies\s*\{/m;
    if (!dependenciesRegex.test(contents)) {
      throw new Error('[withAndroidTls13] Could not locate dependencies block in app/build.gradle.');
    }

    mod.modResults.contents = contents.replace(
      dependenciesRegex,
      (match) => `${match}\n    ${CONSCRYPT_DEPENDENCY}`
    );
    return mod;
  });

  config = withMainApplication(config, (mod) => {
    const language = mod.modResults.language === 'java' ? 'java' : 'kt';
    let contents = mod.modResults.contents;
    contents = addMissingImports(contents, language);
    contents = addConscryptInit(contents, language);
    mod.modResults.contents = contents;
    return mod;
  });

  return config;
}

module.exports = withAndroidTls13;
