// Metro bundles these as assets (metro.config.js): importing one gives its asset id, for
// expo-asset's Asset.fromModule.
declare module '*.txt' {
  const asset: number;
  export default asset;
}
