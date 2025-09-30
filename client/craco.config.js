export default {
  webpack: {
    configure: (webpackConfig) => {
      // Add fallbacks for Node.js core modules
      webpackConfig.resolve.fallback = {
        ...webpackConfig.resolve.fallback,
        "path": require.resolve("path-browserify"),
        "fs": false,
        "crypto": false,
        "stream": false,
        "util": false,
        "buffer": false,
        "process": false
      };

      return webpackConfig;
    },
  },
  devServer: {
    setupMiddlewares: (middlewares) => {
      return middlewares;
    },
  },
};
