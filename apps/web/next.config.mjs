/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Compile shared workspace packages so their TS/TSX is bundled by Next.js.
  transpilePackages: [
    '@motionexai/ui',
    '@motionexai/contracts',
    '@motionexai/auth-client',
    '@motionexai/api-client',
    '@motionexai/realtime-client',
    '@motionexai/meeting-client',
    '@motionexai/config',
  ],
};

export default nextConfig;
