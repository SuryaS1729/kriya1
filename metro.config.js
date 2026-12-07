const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// expo-sqlite's web worker imports its database engine as a WASM asset.
config.resolver.assetExts.push('wasm');

// 3D scripture models (.glb loaded via @typegpu/kit/gltf).
config.resolver.assetExts.push('glb');

module.exports = config;
