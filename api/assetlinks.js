// Android Digital Asset Links Verification for Gangaya Finance App Links
module.exports = (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.status(200).json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: 'in.gangayafinance.app',
        sha256_cert_fingerprints: [
          'AD:FF:81:E0:3A:64:A4:89:17:8D:31:49:42:10:C7:2C:94:32:FC:29:7D:85:72:5F:F4:0E:6E:A1:05:9F:7D:6C'
        ]
      }
    }
  ]);
};
