// Keeps PairBasket's screen out of Android's Recents (the app switcher): the snapshot there
// would show pairing codes. Android 13 and later (API 33+) can hide it without blocking
// screenshots in the app itself; Android takes that snapshot before JavaScript can cover the
// screen, so this has to be native. (iOS is covered in JavaScript; see AppLock.tsx.)
const { withMainActivity } = require('expo/config-plugins');

const MARK = '// PairBasket: no Recents snapshot (plugins/withPrivateRecents.js)';

function withPrivateRecents(config) {
  return withMainActivity(config, (cfg) => {
    let source = cfg.modResults.contents;
    if (cfg.modResults.language !== 'kt') {
      throw new Error('withPrivateRecents expects a Kotlin MainActivity.');
    }
    if (source.includes(MARK)) return cfg;
    if (!/^import android\.os\.Build$/m.test(source)) {
      source = source.replace(/^(package .+\n)/m, '$1import android.os.Build\n');
    }
    const onCreate = /(\n(\s*)super\.onCreate\([^)]*\)\n)/;
    if (!onCreate.test(source)) throw new Error('withPrivateRecents: no super.onCreate(...) in MainActivity.');
    source = source.replace(
      onCreate,
      (_match, line, indent) =>
        `${line}${indent}${MARK}\n${indent}if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)\n`,
    );
    cfg.modResults.contents = source;
    return cfg;
  });
}

module.exports = withPrivateRecents;
