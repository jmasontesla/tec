# ML Kit creates its registrars by reflection. The firebase-components rule that ML Kit pulls in
# keeps the classes but not their constructors, which R8 (on by default in release builds) removes.
-keep class * implements com.google.firebase.components.ComponentRegistrar { void <init>(); }
