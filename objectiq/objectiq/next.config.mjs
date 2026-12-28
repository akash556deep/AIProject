/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    // Allow camera + motion sensors on this origin.
    return [{ source: "/(.*)", headers: [{ key: "Permissions-Policy", value: "camera=(self), accelerometer=(self), gyroscope=(self)" }] }];
  },
};
export default nextConfig;
