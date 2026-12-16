#!/usr/bin/env python3
"""Writes AssistantRemote.xcodeproj (Xcode 16+/26 'synchronized folder' project: every file under AssistantRemote/ is part of the app).
No XcodeGen needed:  python3 ios/make-xcodeproj.py   then open ios/AssistantRemote.xcodeproj, Run (signs with the Bethel Church team)."""
import os
here = os.path.dirname(os.path.abspath(__file__))
proj = os.path.join(here, "AssistantRemote.xcodeproj"); os.makedirs(proj, exist_ok=True)
common = '''ALWAYS_SEARCH_USER_PATHS = NO; ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon; ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME = AccentColor;
				CLANG_ENABLE_MODULES = YES; CODE_SIGN_STYLE = Automatic; CURRENT_PROJECT_VERSION = 1; DEVELOPMENT_TEAM = THW3L89YM6; ENABLE_PREVIEWS = YES;
				GENERATE_INFOPLIST_FILE = YES; INFOPLIST_FILE = Config/Info.plist; INFOPLIST_KEY_UILaunchScreen_Generation = YES;
				IPHONEOS_DEPLOYMENT_TARGET = 26.0; LD_RUNPATH_SEARCH_PATHS = "$(inherited) @executable_path/Frameworks"; MARKETING_VERSION = 1.0.0;
				PRODUCT_BUNDLE_IDENTIFIER = com.assistant.remote; PRODUCT_NAME = "$(TARGET_NAME)"; SDKROOT = iphoneos; SWIFT_VERSION = 5.0;
				SUPPORTED_PLATFORMS = "iphoneos iphonesimulator"; TARGETED_DEVICE_FAMILY = "1,2";'''
pbx = f'''// !$*UTF8*$!
{{
	archiveVersion = 1; classes = {{}}; objectVersion = 77;
	objects = {{
		A00000000000000000000001 /* AssistantRemote.app */ = {{isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = AssistantRemote.app; sourceTree = BUILT_PRODUCTS_DIR; }};
		A00000000000000000000002 /* AssistantRemote */ = {{isa = PBXFileSystemSynchronizedRootGroup; path = AssistantRemote; sourceTree = "<group>"; }};
		A00000000000000000000003 /* Info.plist */ = {{isa = PBXFileReference; lastKnownFileType = text.plist.xml; path = Config/Info.plist; sourceTree = "<group>"; }};
		A00000000000000000000004 /* Frameworks */ = {{isa = PBXFrameworksBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; }};
		A00000000000000000000005 = {{isa = PBXGroup; children = (A00000000000000000000002, A00000000000000000000003, A00000000000000000000006); sourceTree = "<group>"; }};
		A00000000000000000000006 /* Products */ = {{isa = PBXGroup; children = (A00000000000000000000001); name = Products; sourceTree = "<group>"; }};
		A00000000000000000000007 /* AssistantRemote */ = {{isa = PBXNativeTarget; buildConfigurationList = A00000000000000000000010; buildPhases = (A00000000000000000000008, A00000000000000000000004, A00000000000000000000009); buildRules = (); dependencies = (); fileSystemSynchronizedGroups = (A00000000000000000000002); name = AssistantRemote; productName = AssistantRemote; productReference = A00000000000000000000001; productType = "com.apple.product-type.application"; }};
		A00000000000000000000008 /* Sources */ = {{isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; }};
		A00000000000000000000009 /* Resources */ = {{isa = PBXResourcesBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; }};
		A0000000000000000000000A /* Project */ = {{isa = PBXProject; attributes = {{BuildIndependentTargetsInParallel = 1; LastSwiftUpdateCheck = 2600; LastUpgradeCheck = 2600; }}; buildConfigurationList = A0000000000000000000000B; compatibilityVersion = "Xcode 14.0"; developmentRegion = en; hasScannedForEncodings = 0; knownRegions = (en, Base); mainGroup = A00000000000000000000005; productRefGroup = A00000000000000000000006; projectDirPath = ""; projectRoot = ""; targets = (A00000000000000000000007); }};
		A0000000000000000000000B = {{isa = XCConfigurationList; buildConfigurations = (A0000000000000000000000C, A0000000000000000000000D); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; }};
		A0000000000000000000000C /* Debug */ = {{isa = XCBuildConfiguration; buildSettings = {{ALWAYS_SEARCH_USER_PATHS = NO; ONLY_ACTIVE_ARCH = YES; SDKROOT = iphoneos; SWIFT_OPTIMIZATION_LEVEL = "-Onone"; SWIFT_ACTIVE_COMPILATION_CONDITIONS = DEBUG;}}; name = Debug; }};
		A0000000000000000000000D /* Release */ = {{isa = XCBuildConfiguration; buildSettings = {{ALWAYS_SEARCH_USER_PATHS = NO; SDKROOT = iphoneos; SWIFT_COMPILATION_MODE = wholemodule; VALIDATE_PRODUCT = YES;}}; name = Release; }};
		A00000000000000000000010 = {{isa = XCConfigurationList; buildConfigurations = (A00000000000000000000011, A00000000000000000000012); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; }};
		A00000000000000000000011 /* Debug */ = {{isa = XCBuildConfiguration; buildSettings = {{{common}}}; name = Debug; }};
		A00000000000000000000012 /* Release */ = {{isa = XCBuildConfiguration; buildSettings = {{{common}}}; name = Release; }};
	}};
	rootObject = A0000000000000000000000A;
}}
'''
open(os.path.join(proj, "project.pbxproj"), "w").write(pbx)
print("wrote", proj)
