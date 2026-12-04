Pod::Spec.new do |s|
  s.name           = 'RosterOcr'
  s.version        = '1.0.0'
  s.summary        = 'On-device text recognition for roster photos'
  s.description    = 'Reads the text in a photo of a paper roster with Apple Vision. The photo never leaves the device.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
