"""URL configuration for Weather-Aware Truck Routing."""
from django.conf import settings
from django.urls import include, path, re_path
from django.views.generic import TemplateView

urlpatterns = [
    path("api/", include("routing.urls")),
]

if settings.FRONTEND_DIST.exists():
    urlpatterns += [
        re_path(r"^(?!api/|assets/).*$", TemplateView.as_view(template_name="index.html")),
    ]
