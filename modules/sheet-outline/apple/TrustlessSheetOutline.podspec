Pod::Spec.new do |s|
  s.name = 'TrustlessSheetOutline'
  s.version = '1.0.0'
  s.summary = 'A transparent sheet border that follows the UIKit container.'
  s.homepage = 'https://github.com/TrustlessWallet/Trustless'
  s.author = 'Trustless'
  s.license = 'GPL-3.0'
  s.source = { git: 'https://github.com/TrustlessWallet/Trustless.git' }
  s.platform = :ios, '16.4'
  s.static_framework = true
  s.swift_version = '5.9'
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
