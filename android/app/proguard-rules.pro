# AVEN360 ERP Android R8/ProGuard Rules
-keep class in.avenautomation.aven360.AvenNativeBridgePlugin { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}
-keepattributes *Annotation*
