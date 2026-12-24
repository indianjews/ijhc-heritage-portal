import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    '/api/files/*': ['./assets/fonts/Heebo.ttf', './assets/fonts/OFL.txt'],
    // The My Space banner reads the photographs in public/images/ at request time.
    '/my-space': ['./public/images/**/*'],
    '/api/my-space/banner': ['./public/images/**/*'],
  },
};

export default nextConfig;
