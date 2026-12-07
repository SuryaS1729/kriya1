module.exports = function (api) {
  api.cache(true);

  return {
    presets: [
      'babel-preset-expo',
    ],

    plugins: [
      [
        'module-resolver',
        {
          alias: {
            '@': './',
          },
        },
      ],
      'unplugin-typegpu/babel',
      // Worklets plugin is added automatically by babel-preset-expo.
    ],
  };
};
