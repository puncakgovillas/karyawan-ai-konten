package com.puncakgovillas.admin;

import android.content.Context;

final class BuildConfigVersi {
    static String nama(Context c) {
        try {
            return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "1";
        }
    }
}
